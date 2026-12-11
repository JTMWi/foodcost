import { sql } from "kysely";
import type { Db } from "@foodcost/db";

/**
 * The security log (ASVS 5.0 V16): who signed in or failed to, lock-outs,
 * role and two-factor changes, restores, refusals. Never a password, code or
 * token. Kept 180 days (`pruneSecurityEvents`), then removed: addresses are
 * personal data.
 */
export interface SecurityEvent {
  kind: string;
  userId?: string | null;
  companyId?: string | null;
  email?: string | null;
  ip?: string | null;
  detail?: Record<string, unknown> | null;
}

export const SECURITY_LOG_DAYS = 180;

export async function logSecurity(db: Db, ev: SecurityEvent, now: number = Date.now()): Promise<void> {
  await db.kysely
    .insertInto("security_events")
    .values({
      id: crypto.randomUUID(),
      at: now,
      kind: ev.kind,
      user_id: ev.userId ?? null,
      company_id: ev.companyId ?? null,
      email: ev.email ? ev.email.toLowerCase().slice(0, 200) : null,
      ip: ev.ip ?? null,
      detail: ev.detail ? JSON.stringify(ev.detail).slice(0, 2000) : null,
    })
    .execute();
}

export async function pruneSecurityEvents(db: Db, now: number = Date.now()): Promise<number> {
  const r = await db.kysely
    .deleteFrom("security_events")
    .where("at", "<", now - SECURITY_LOG_DAYS * 86_400_000)
    .executeTakeFirst();
  await db.kysely
    .deleteFrom("sign_in_failures")
    .where("first_at", "<", now - 86_400_000)
    .where((w) => w.or([w("locked_until", "is", null), w("locked_until", "<", now)]))
    .execute();
  return Number(r.numDeletedRows ?? 0);
}

export interface SecurityEventView {
  id: string;
  at: number;
  kind: string;
  userId: string | null;
  email: string | null;
  ip: string | null;
  detail: Record<string, unknown> | null;
}

/** A company's events, and the sign-in events of the people in it; newest first. */
export async function listSecurityEvents(
  db: Db,
  companyId: string,
  opts: { limit?: number; before?: number } = {},
): Promise<SecurityEventView[]> {
  const limit = Math.min(Math.max(1, opts.limit ?? 100), 500);
  const { rows: members } = await sql<{ id: string; email: string }>`
    select u.id, u.email from memberships m join users u on u.id = m."userId" where m."organizationId" = ${companyId}`.execute(db.kysely);
  const ids = members.map((m) => m.id);
  const emails = members.map((m) => m.email.toLowerCase());
  // Sign-in events carry no company: show those of the company's own people (failed ones only know the address).
  let q = db.kysely
    .selectFrom("security_events")
    .selectAll()
    .where((w) =>
      w.or([
        w("company_id", "=", companyId),
        ...(ids.length ? [w.and([w("company_id", "is", null), w.or([w("user_id", "in", ids), w("email", "in", emails)])])] : []),
      ]),
    );
  if (opts.before) q = q.where("at", "<", opts.before);
  const rows = await q.orderBy("at", "desc").limit(limit).execute();
  return rows.map((r) => {
    let detail: Record<string, unknown> | null = null;
    try {
      detail = r.detail ? JSON.parse(r.detail) : null;
    } catch {
      /* damaged */
    }
    return { id: r.id, at: Number(r.at), kind: r.kind, userId: r.user_id, email: r.email, ip: r.ip, detail };
  });
}

/* ---------------- account lock-out (ASVS 5.0 V6.3.1) ---------------- */

/**
 * Wrong passwords within the window before sign-in is locked, and for how long.
 * `failures` counts one account from one address: whoever is guessing locks their own address, and the
 * account's owner, somewhere else, can still sign in. `anyAddress` counts one account from all addresses
 * together and locks it for everyone, so guessing spread over many addresses is stopped too.
 */
export const LOCKOUT = { failures: 10, anyAddress: 50, windowMs: 15 * 60_000, lockMs: 15 * 60_000 } as const;

const ANY_ADDRESS = "*";
/** One bucket for requests whose address the server couldn't tell. */
const bucket = (ip: string | null | undefined) => (ip && ip !== ANY_ADDRESS ? ip : "");

/** Minutes left on a lock for this account from this address, or 0 when it may try. */
export async function lockedFor(db: Db, email: string, ip: string | null, now: number = Date.now()): Promise<number> {
  const rows = await db.kysely
    .selectFrom("sign_in_failures")
    .select("locked_until")
    .where("email", "=", email.toLowerCase())
    .where("ip", "in", [bucket(ip), ANY_ADDRESS])
    .execute();
  const until = Math.max(0, ...rows.map((r) => (r.locked_until ? Number(r.locked_until) : 0)));
  return until > now ? Math.ceil((until - now) / 60_000) : 0;
}

async function count(db: Db, email: string, ip: string, limit: number, now: number): Promise<boolean> {
  const row = await db.kysely.selectFrom("sign_in_failures").selectAll().where("email", "=", email).where("ip", "=", ip).executeTakeFirst();
  const fresh = !row || now - Number(row.first_at) > LOCKOUT.windowMs || (row.locked_until != null && Number(row.locked_until) <= now);
  const failures = fresh ? 1 : row!.failures + 1;
  const lock = failures >= limit ? now + LOCKOUT.lockMs : null;
  if (!row)
    await db.kysely
      .insertInto("sign_in_failures")
      .values({ email, ip, failures, first_at: now, locked_until: lock })
      .onConflict((oc) => oc.columns(["email", "ip"]).doUpdateSet({ failures: (eb) => eb("sign_in_failures.failures", "+", 1) }))
      .execute();
  else
    await db.kysely
      .updateTable("sign_in_failures")
      .set({ failures, first_at: fresh ? now : Number(row.first_at), locked_until: lock })
      .where("email", "=", email)
      .where("ip", "=", ip)
      .execute();
  return lock != null;
}

/** Counts a wrong password; returns true when this one locked sign-in (for this address, or for every address). */
export async function recordFailure(db: Db, email: string, ip: string | null, now: number = Date.now()): Promise<boolean> {
  const key = email.toLowerCase();
  const here = await count(db, key, bucket(ip), LOCKOUT.failures, now);
  const everywhere = await count(db, key, ANY_ADDRESS, LOCKOUT.anyAddress, now);
  return here || everywhere;
}

/** A right password forgets the wrong ones from this address. Other addresses keep their own count. */
export async function clearFailures(db: Db, email: string, ip: string | null): Promise<void> {
  await db.kysely.deleteFrom("sign_in_failures").where("email", "=", email.toLowerCase()).where("ip", "=", bucket(ip)).execute();
}
