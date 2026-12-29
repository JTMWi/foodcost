import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { haveIBeenPwned, organization, twoFactor } from "better-auth/plugins";
import { sql } from "kysely";
import { withCompany, type Db } from "@foodcost/db";
import { rolesOf } from "./access.ts";
import { ac, roles } from "./roles.ts";
import { clearFailures, lockedFor, LOCKOUT, logSecurity, recordFailure, type SecurityEvent } from "./security.ts";

export interface Invitation {
  email: string;
  inviterName: string;
  companyName: string;
  role: string;
  /** Link the invited person opens to accept. */
  url: string;
}

export interface AuthConfig {
  db: Db;
  /** At least 32 random characters, kept outside the database (BETTER_AUTH_SECRET). */
  secret: string;
  /** Public address of the app, e.g. https://foodcost.example.com */
  baseURL: string;
  trustedOrigins?: string[];
  /** Check new passwords against known breaches (needs internet; k-anonymity, the password never leaves). */
  breachedPasswordCheck?: boolean;
  /** Time zone for the first site of a new company. */
  defaultTimeZone?: string;
  /** What the install is called (PRODUCT_NAME): the name an authenticator app shows for two-step sign-in. */
  productName?: string;
  sendInvitation?: (invitation: Invitation) => Promise<void>;
  now?: () => number;
  /** Signed out after this long without using the app (SESSION_IDLE_HOURS, default 24). */
  sessionIdleHours?: number;
  /** Sign in with a Google account (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, this server's own registration with Google). Off when left out. */
  google?: { clientId: string; clientSecret: string };
}

/** Header the server sets to the client's real address, for sign-in throttling. */
export const CLIENT_IP_HEADER = "x-foodcost-client-ip";

/** Header a sign-up carries the invitation id in (every account after the first needs one). */
export const INVITATION_HEADER = "x-invitation-id";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Paths whose outcome goes in the security log (after the request), with the event name for success. */
const LOGGED: Record<string, string> = {
  "/change-password": "password.changed",
  "/reset-password": "password.reset_with_link",
  "/two-factor/enable": "two_factor.enabled",
  "/two-factor/disable": "two_factor.disabled",
  "/organization/create": "company.created",
  "/organization/update-member-role": "member.role_changed",
  "/organization/remove-member": "member.removed",
  "/organization/invite-member": "invitation.created",
  "/organization/cancel-invitation": "invitation.cancelled",
  "/organization/accept-invitation": "invitation.accepted",
  "/revoke-session": "session.revoked",
  "/revoke-sessions": "sessions.revoked",
  "/revoke-other-sessions": "sessions.revoked",
};
/** Request fields that may be kept in the log (never passwords, codes or tokens). */
const SAFE_FIELDS = ["email", "role", "memberId", "memberIdOrEmail", "organizationId", "invitationId", "userId"];

/**
 * Better Auth with our table names. Its own columns keep Better Auth's
 * camelCase names; the companies table is shared with our schema, so its
 * created_at and prices_include_tax are mapped.
 */
export function authOptions(cfg: AuthConfig) {
  if (cfg.secret.length < 32) throw new Error("The auth secret must be at least 32 characters.");
  const db = cfg.db;
  const now = cfg.now ?? Date.now;
  const idleHours = cfg.sessionIdleHours ?? 24;
  if (!(idleHours >= 1 && idleHours <= 24 * 30)) throw new Error("The idle time must be from 1 hour to 30 days.");
  const idleSeconds = Math.round(idleHours * HOUR);
  // The log must never stop someone signing in: a failed write is only reported.
  const log = async (ev: SecurityEvent) => {
    try {
      await logSecurity(db, ev, now());
    } catch (e) {
      console.error("security log failed", (e as Error).message);
    }
  };

  /** Whose reset link a request used (token to person), between the check before and the log line after. */
  const resetOwners = new Map<string, { userId: string; email: string }>();

  return {
    appName: cfg.productName ?? "Foodcost",
    secret: cfg.secret,
    baseURL: cfg.baseURL,
    trustedOrigins: cfg.trustedOrigins ?? [],
    database: { db: db.kysely, type: db.kind },

    user: {
      modelName: "users",
      // The same rule as an email sign-up, for a provider's sign-in (ADR 0048): a new person only through an open
      // invitation to the address the provider vouches for. Throwing here refuses, so a mistake never lets anyone in.
      validateUserInfo: async ({ user, source }, context) => {
        if (source.method !== "oauth") return;
        const email = String(user.email ?? "")
          .trim()
          .toLowerCase();
        const ip = context.headers?.get(CLIENT_IP_HEADER) ?? null;
        const refuse = async (reason: string, message: string) => {
          await log({ kind: "sign_up.refused", email, ip, detail: { reason, with: source.oauth?.providerId ?? null } });
          return { error: reason, errorDescription: message };
        };
        // A provider that does not say the address is checked proves nothing about whose it is.
        if (user.emailVerified !== true)
          return refuse("email_not_verified", "That account's email address is not verified by the provider.");
        if (source.action !== "create-user") return;
        const { rows: users } = await sql<{ n: number }>`select count(*) as n from users`.execute(db.kysely);
        if (Number(users[0]?.n ?? 0) === 0) return refuse("set_up_first", "Set up the first account with an email address and a password.");
        const { rows } = await sql<{ role: string }>`
          select role from invitations
          where lower(email) = ${email} and status = 'pending' and "expiresAt" > ${new Date(now()).toISOString()}`.execute(db.kysely);
        if (rows.length === 0)
          return refuse(
            "not_invited",
            "Ask an admin to invite you first, using the address of this account, then open the link in the invitation.",
          );
        // Owners and admins keep a password: it is what they type again before the changes that matter most.
        if (rows.some((r) => rolesOf(r.role).some((x) => x === "owner" || x === "admin")))
          return refuse("needs_password", "Owners and admins sign in with a password. Use the email and password form on the invitation.");
      },
    },
    account: {
      modelName: "accounts",
      // A person who already has a password account is the same person when the provider vouches for the same address.
      ...(cfg.google ? { accountLinking: { enabled: true, trustedProviders: ["google"] } } : {}),
    },
    socialProviders: cfg.google
      ? { google: { clientId: cfg.google.clientId, clientSecret: cfg.google.clientSecret, prompt: "select_account" } }
      : {},
    verification: { modelName: "verifications" },
    session: {
      modelName: "sessions",
      // Idle timeout: a session ends after this long unused; using the app moves the end along (at most
      // once an hour). The absolute limit (SESSION_MAX_DAYS) is checked by the server (apps/server session.ts).
      expiresIn: idleSeconds,
      updateAge: Math.min(HOUR, Math.floor(idleSeconds / 4)),
      // Changing a password or 2FA needs a sign-in from the last 15 minutes. People are changed only through the
      // server's team routes (they ask for the password again); the library's own organization routes for that are
      // closed in apps/server/src/app.ts, so this age does not guard them.
      freshAge: 15 * MINUTE,
    },

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
    },

    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rate_limits",
      window: MINUTE,
      max: 100,
      customRules: {
        "/sign-in/email": { window: MINUTE, max: 5 },
        "/sign-up/email": { window: MINUTE, max: 5 },
        "/reset-password": { window: MINUTE, max: 10 },
        "/two-factor/verify-totp": { window: MINUTE, max: 5 },
        "/two-factor/verify-backup-code": { window: MINUTE, max: 5 },
      },
    },

    advanced: {
      // The server puts the connection's address here (apps/server client-ip.ts) and removes any copy the
      // client sent; X-Forwarded-For, Better Auth's default, can be made up by anyone.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      cookiePrefix: "foodcost",
      useSecureCookies: cfg.baseURL.startsWith("https://"),
    },

    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
        const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "")
          .trim()
          .toLowerCase();
        // A locked account gets no further password checks until the lock runs out. Any address can be
        // locked, existing or not, so the answer doesn't reveal which addresses have an account.
        if (ctx.path === "/sign-in/email" && email) {
          const minutes = await lockedFor(db, email, ip, now());
          if (minutes > 0) {
            await log({ kind: "sign_in.refused_locked", email, ip });
            throw new APIError("TOO_MANY_REQUESTS", {
              message: `Too many wrong passwords for this account. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
            });
          }
        }
        // A reset link knows whose it is only before it is used up: remember that for the log line written afterwards.
        if (ctx.path === "/reset-password") {
          const token = String((ctx.body as { token?: unknown } | undefined)?.token ?? "");
          const found = token ? await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`) : null;
          const user = found ? await ctx.context.internalAdapter.findUserById(found.value) : null;
          if (user) resetOwners.set(token, { userId: user.id, email: user.email });
          return;
        }
        // Only the very first person may sign up freely (they set the place up).
        // After that, an account needs an open invitation, shown by its id (from the invitation link) in the
        // X-Invitation-Id header: knowing someone's address alone doesn't let a stranger take their place.
        if (ctx.path !== "/sign-up/email") return;
        const { rows: users } = await sql<{ n: number }>`select count(*) as n from users`.execute(db.kysely);
        if (Number(users[0]?.n ?? 0) === 0) return;
        const invitationId = ctx.headers?.get(INVITATION_HEADER)?.trim() ?? "";
        const { rows } = await sql<{ n: number }>`
          select count(*) as n from invitations
          where id = ${invitationId} and lower(email) = ${email} and status = 'pending' and "expiresAt" > ${new Date(now()).toISOString()}`.execute(
          db.kysely,
        );
        if (Number(rows[0]?.n ?? 0) === 0) {
          await log({ kind: "sign_up.refused", email, ip });
          throw new APIError("FORBIDDEN", { message: "Ask an admin to invite you first, then open the link in the invitation." });
        }
      }),

      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned as unknown;
        const failed = returned instanceof APIError;
        const ip = ctx.headers?.get(CLIENT_IP_HEADER) ?? null;
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        const email =
          String(body.email ?? "")
            .trim()
            .toLowerCase() || null;
        const userId = (ctx.context.newSession?.user.id ?? ctx.context.session?.user.id ?? null) as string | null;

        if (ctx.path === "/sign-in/email") {
          if (failed && (returned as APIError).statusCode === 401 && email) {
            const locked = await recordFailure(db, email, ip, now());
            await log({ kind: "sign_in.failed", email, ip });
            if (locked)
              await log({ kind: "account.locked", email, ip, detail: { minutes: LOCKOUT.lockMs / 60_000, failures: LOCKOUT.failures } });
          } else if (!failed && email) {
            await clearFailures(db, email, ip);
            const twoFactor = (returned as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect === true;
            await log({
              kind: twoFactor ? "sign_in.password_ok" : "sign_in.ok",
              email,
              ip,
              userId,
              detail: twoFactor ? { next: "two-factor code" } : null,
            });
          }
          return;
        }
        // The way back from a provider ends in a redirect, so success is a session that was just made.
        if (ctx.path === "/callback/:id") {
          const made = ctx.context.newSession;
          if (made)
            await log({
              kind: "sign_in.ok",
              email: made.user.email,
              ip,
              userId: made.user.id,
              detail: { with: ctx.params?.id ?? "provider" },
            });
          return;
        }
        if (ctx.path === "/two-factor/verify-totp" || ctx.path === "/two-factor/verify-backup-code") {
          await log({
            kind: failed ? "two_factor.failed" : "sign_in.ok",
            ip,
            userId,
            detail: { with: ctx.path.endsWith("totp") ? "authenticator code" : "backup code" },
          });
          return;
        }
        if (ctx.path === "/sign-up/email" && !failed) {
          const user = (returned as { user?: { id?: string; createdAt?: unknown } } | null)?.user;
          // Two people setting up a new server at the same moment: the first account wins, the other is taken back.
          if (user?.id && !ctx.headers?.get(INVITATION_HEADER)) {
            const { rows } = await sql<{ id: string }>`select id from users order by "createdAt", id limit 1`.execute(db.kysely);
            if (rows[0] && rows[0].id !== user.id) {
              await ctx.context.internalAdapter.deleteUser(user.id);
              await log({ kind: "sign_up.refused", email, ip, detail: { reason: "someone else set up the server first" } });
              throw new APIError("FORBIDDEN", { message: "Someone else set up this server a moment ago. Ask them to invite you." });
            }
          }
          await log({ kind: "sign_up", email, ip, userId: user?.id ?? null });
          return;
        }
        const kind = LOGGED[ctx.path];
        if (!kind) return;
        if (ctx.path === "/reset-password") {
          const token = String(body.token ?? "");
          const owner = resetOwners.get(token);
          resetOwners.delete(token);
          await log({ kind: failed ? `${kind}.failed` : kind, ip, userId: owner?.userId ?? null, email: owner?.email ?? null });
          return;
        }
        const detail = Object.fromEntries(SAFE_FIELDS.filter((k) => body[k] != null).map((k) => [k, body[k]]));
        // A business just made is the company of its own log line.
        const madeId = ctx.path === "/organization/create" ? (returned as { id?: string } | null)?.id : undefined;
        const companyId =
          madeId ??
          (body.organizationId as string | undefined) ??
          (ctx.context.session?.session as { activeOrganizationId?: string } | undefined)?.activeOrganizationId ??
          null;
        await log({ kind: failed ? `${kind}.failed` : kind, ip, userId, companyId, detail: Object.keys(detail).length ? detail : null });
      }),
    },

    plugins: [
      organization({
        ac,
        roles,
        // Hardening 3.1: the library lets every signed-in person make a business and become its owner. Here only
        // an owner may make another; see `mayCreateCompany`.
        allowUserToCreateOrganization: (user: { id: string }) => mayCreateCompany(db, user.id),
        creatorRole: "owner",
        invitationExpiresIn: 7 * DAY,
        schema: {
          organization: {
            modelName: "companies",
            additionalFields: {
              country: { type: "string", required: true, input: true },
              currency: { type: "string", required: true, input: true },
              pricesIncludeTax: { type: "number", required: false, defaultValue: 1, fieldName: "prices_include_tax", input: true },
            },
          },
          member: { modelName: "memberships" },
          invitation: { modelName: "invitations" },
        },
        organizationHooks: {
          // Every company starts with one site, so stock and devices have a home.
          afterCreateOrganization: async ({ organization: company }) => {
            await withCompany(db, company.id, (s) =>
              s
                .insertInto("sites", {
                  id: crypto.randomUUID(),
                  name: "Main",
                  time_zone: cfg.defaultTimeZone ?? "Europe/Brussels",
                  establishment_number: null,
                  has_registered_till: 0,
                  business_day_starts_minute: 300,
                  clock_rules: null,
                  archived_at: null,
                  created_at: now(),
                })
                .execute(),
            );
          },
        },
        sendInvitationEmail: async (data) => {
          await cfg.sendInvitation?.({
            email: data.email,
            inviterName: data.inviter.user.name,
            companyName: data.organization.name,
            role: data.role,
            url: `${cfg.baseURL.replace(/\/+$/, "")}/#join/${data.id}`,
          });
        },
      }),
      twoFactor({ issuer: cfg.productName ?? "Foodcost", schema: { twoFactor: { modelName: "two_factors" } } }),
      ...(cfg.breachedPasswordCheck ? [haveIBeenPwned()] : []),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(cfg: AuthConfig) {
  return betterAuth(authOptions(cfg));
}
export type Auth = ReturnType<typeof createAuth>;

/** What the sign-in library is about to change in the database. */
export interface AuthChanges {
  /** Tables it will make. */
  created: string[];
  /** Tables that get a new column. */
  added: string[];
  /** New indexes. */
  indexes: number;
}

/**
 * Creates or updates Better Auth's tables. Run after the app's own migrations.
 *
 * `beforeChange` is asked once, before anything is written, when the library has something to change and the database already holds
 * accounts: the place to keep a copy first (the app's own steps do that in `upgradeDatabase`, which cannot see these). It may throw to stop.
 */
export async function migrateAuth(cfg: AuthConfig, opts: { beforeChange?: (changes: AuthChanges) => Promise<void> } = {}): Promise<void> {
  const plan = await getMigrations(authOptions(cfg));
  const changes: AuthChanges = {
    created: plan.toBeCreated.map((t) => t.table),
    added: plan.toBeAdded.map((t) => t.table),
    indexes: plan.toBeAddedIndexes.length,
  };
  if (opts.beforeChange && (changes.created.length || changes.added.length || changes.indexes) && (await holdsAccounts(cfg.db)))
    await opts.beforeChange(changes);
  await plan.runMigrations();
}

/** True when the library's user table exists and has a row: a new install has nothing worth a copy. */
async function holdsAccounts(db: Db): Promise<boolean> {
  try {
    const { rows } = await sql<{ id: string }>`select id from users limit 1`.execute(db.kysely);
    return rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Who may make a business: someone who owns one already, and the person who starts a new install (no business exists yet). Anyone else
 * without a business, such as someone removed from every team or invited and not yet joined, may not: they would become the owner of a
 * business of their own on somebody else's server. The app shows them a page that says to ask for an invitation.
 */
export async function mayCreateCompany(db: Db, userId: string): Promise<boolean> {
  const { rows } = await sql<{ role: string }>`select role from memberships where "userId" = ${userId}`.execute(db.kysely);
  if (rows.some((r) => r.role.split(",").includes("owner"))) return true;
  if (rows.length > 0) return false;
  const any = await sql<{ id: string }>`select id from companies limit 1`.execute(db.kysely);
  return any.rows.length === 0;
}
