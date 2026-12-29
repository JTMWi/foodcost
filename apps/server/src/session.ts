import type { Context, MiddlewareHandler } from "hono";
import {
  clearFailures,
  lockedFor,
  logSecurity,
  providerOnly,
  recordFailure,
  signInMethodsOf,
  type Auth,
  type SecurityEvent,
} from "@foodcost/auth";
import type { Db } from "@foodcost/db";

/** The signed-in session, as the guard found it; set on every /api/me and /api/kitchen request. */
export interface SessionInfo {
  id: string;
  userId: string;
  email: string;
  createdAt: number;
  activeCompanyId: string | null;
}
export type SessionVars = { session?: SessionInfo; ip?: string | null };

/** How long a typed password counts for the actions that ask for it again (ASVS 5.0 V7.5). */
export const REAUTH_MS = 10 * 60_000;
/** How recent a provider sign-in must be to stand in for a typed password (ADR 0048). */
export const PROVIDER_FRESH_MS = 5 * 60_000;

export interface SessionGuardOptions {
  db: Db;
  auth: Auth;
  /** SESSION_MAX_DAYS: signed out this long after signing in, however busy (ASVS 5.0 V7.3.2). */
  maxDays: number;
  ip: (c: Context) => string | null;
  now?: () => number;
}

/** Writes a security event; a failed write is reported, never shown to the person. */
export function securityLog(db: Db, now: () => number = Date.now) {
  return async (ev: SecurityEvent) => {
    try {
      await logSecurity(db, ev, now());
    } catch (e) {
      console.error("security log failed", (e as Error).message);
    }
  };
}

/**
 * Finds the session for the request and ends it once it is older than the
 * absolute limit. The idle limit is Better Auth's own (sessions expire after
 * SESSION_IDLE_HOURS without use).
 */
export function sessionGuard({
  db,
  auth,
  maxDays,
  ip,
  now = Date.now,
}: SessionGuardOptions): MiddlewareHandler<{ Variables: SessionVars }> {
  const log = securityLog(db, now);
  const maxMs = maxDays * 86_400_000;
  return async (c, next) => {
    c.set("ip", ip(c));
    const found = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    if (found) {
      const createdAt = new Date(found.session.createdAt).getTime();
      if (now() - createdAt > maxMs) {
        await db.kysely
          .deleteFrom("sessions" as never)
          .where("id" as never, "=", found.session.id as never)
          .execute();
        await log({
          kind: "session.expired",
          userId: found.user.id,
          email: found.user.email,
          ip: c.get("ip") ?? null,
          detail: { days: maxDays },
        });
        return c.json({ error: `You signed in more than ${maxDays} day${maxDays === 1 ? "" : "s"} ago. Sign in again to go on.` }, 401);
      }
      c.set("session", {
        id: found.session.id,
        userId: found.user.id,
        email: found.user.email,
        createdAt,
        activeCompanyId: (found.session as { activeOrganizationId?: string | null }).activeOrganizationId ?? null,
      });
    }
    await next();
  };
}

/**
 * "Type your password again" before the most damaging actions (restoring,
 * downloading or deleting a backup). Remembered per session for 10 minutes,
 * in memory: a restart only means typing it once more. Wrong passwords count
 * towards the account lock-out like wrong sign-ins do.
 */
export function passwordConfirmations(db: Db, auth: Auth, now: () => number = Date.now) {
  const confirmed = new Map<string, number>();
  const log = securityLog(db, now);
  const sweep = () => {
    const t = now();
    for (const [k, at] of confirmed) if (t - at > REAUTH_MS) confirmed.delete(k);
  };

  const how = async (session: SessionInfo): Promise<{ method: "password" | "provider"; provider: string | null; fresh: boolean }> => {
    const m = (await signInMethodsOf(db, [session.userId])).get(session.userId);
    if (!providerOnly(m)) return { method: "password", provider: null, fresh: false };
    return { method: "provider", provider: m?.providers[0] ?? null, fresh: now() - session.createdAt <= PROVIDER_FRESH_MS };
  };

  return {
    /** True when this session typed its password in the last 10 minutes. */
    recent(session: SessionInfo | undefined): boolean {
      sweep();
      return Boolean(session && confirmed.has(session.id));
    },
    /** Checks the password; answers the request. */
    async confirm(c: Context, session: SessionInfo, password: string, companyId: string | null): Promise<Response> {
      const ip = (c.get("ip") as string | null | undefined) ?? null;
      const minutes = await lockedFor(db, session.email, ip, now());
      if (minutes > 0) {
        await log({ kind: "password_confirm.refused_locked", userId: session.userId, companyId, email: session.email, ip });
        return c.json(
          { error: `Too many wrong passwords for this account. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
          429,
        );
      }
      const ok = password
        ? await auth.api.verifyPassword({ headers: c.req.raw.headers, body: { password } }).then(
            () => true,
            () => false,
          )
        : false;
      if (!ok) {
        const locked = await recordFailure(db, session.email, ip, now());
        await log({ kind: "password_confirm.failed", userId: session.userId, companyId, email: session.email, ip });
        if (locked) await log({ kind: "account.locked", userId: session.userId, email: session.email, ip });
        return c.json({ error: "That password isn't right.", field: "password" }, 400);
      }
      await clearFailures(db, session.email, ip);
      confirmed.set(session.id, now());
      await log({ kind: "password_confirm.ok", userId: session.userId, companyId, email: session.email, ip });
      return c.json({ ok: true, validMinutes: REAUTH_MS / 60_000 });
    },
    /**
     * What this person is asked for: their password, or (a login with no password) a fresh sign-in with their provider.
     * `fresh` is true when the session itself is a provider sign-in made in the last 5 minutes.
     */
    how,
    /**
     * The same confirmation for a login with no password: a session made by signing in with the provider in the last
     * 5 minutes. A new sign-in makes a new session, so an older session (or a stolen cookie) never counts.
     */
    async confirmProvider(c: Context, session: SessionInfo, companyId: string | null): Promise<Response> {
      const ip = (c.get("ip") as string | null | undefined) ?? null;
      const found = await how(session);
      if (found.method !== "provider") {
        await log({
          kind: "password_confirm.failed",
          userId: session.userId,
          companyId,
          email: session.email,
          ip,
          detail: { reason: "has_password" },
        });
        return c.json({ error: "That password isn't right.", field: "password" }, 400);
      }
      if (!found.fresh) {
        await log({
          kind: "password_confirm.failed",
          userId: session.userId,
          companyId,
          email: session.email,
          ip,
          detail: { reason: "provider_stale", with: found.provider },
        });
        return c.json({ error: "Sign in again with your provider to do this.", provider: found.provider }, 403);
      }
      confirmed.set(session.id, now());
      await log({
        kind: "password_confirm.ok",
        userId: session.userId,
        companyId,
        email: session.email,
        ip,
        detail: { with: found.provider },
      });
      return c.json({ ok: true, validMinutes: REAUTH_MS / 60_000 });
    },
    /** Forgets every confirmation (tests). */
    clear() {
      confirmed.clear();
    },
  };
}
export type PasswordConfirmations = ReturnType<typeof passwordConfirmations>;

/** The answer for an action that needs the password again: the app asks for it and retries. */
export function needPassword(c: Context): Response {
  return c.json({ error: "Type your password again to do this.", reauth: true }, 403);
}
