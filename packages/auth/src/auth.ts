import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { haveIBeenPwned, organization, twoFactor } from "better-auth/plugins";
import { sql } from "kysely";
import { withCompany, type Db } from "@foodcost/db";
import { ac, roles } from "./roles.ts";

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
  sendInvitation?: (invitation: Invitation) => Promise<void>;
  now?: () => number;
}

/** Header the server sets to the client's real address, for sign-in throttling. */
export const CLIENT_IP_HEADER = "x-foodcost-client-ip";

/** Header a sign-up carries the invitation id in (every account after the first needs one). */
export const INVITATION_HEADER = "x-invitation-id";

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

/**
 * Better Auth with our table names. Its own columns keep Better Auth's
 * camelCase names; the companies table is shared with our schema, so its
 * created_at and prices_include_tax are mapped.
 */
export function authOptions(cfg: AuthConfig) {
  if (cfg.secret.length < 32) throw new Error("The auth secret must be at least 32 characters.");
  const db = cfg.db;
  const now = cfg.now ?? Date.now;

  return {
    appName: "Foodcost",
    secret: cfg.secret,
    baseURL: cfg.baseURL,
    trustedOrigins: cfg.trustedOrigins ?? [],
    database: { db: db.kysely, type: db.kind },

    user: { modelName: "users" },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    session: {
      modelName: "sessions",
      expiresIn: 14 * DAY,
      updateAge: DAY,
      // Changing a password, 2FA or people needs a sign-in from the last 15 minutes.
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
      // Only the very first person may sign up freely (they set the place up).
      // After that, an account needs an open invitation, shown by its id (from the invitation link) in the
      // X-Invitation-Id header: knowing someone's address alone doesn't let a stranger take their place.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "").trim().toLowerCase();
        const { rows: users } = await sql<{ n: number }>`select count(*) as n from users`.execute(db.kysely);
        if (Number(users[0]?.n ?? 0) === 0) return;
        const invitationId = ctx.headers?.get(INVITATION_HEADER)?.trim() ?? "";
        const { rows } = await sql<{ n: number }>`
          select count(*) as n from invitations
          where id = ${invitationId} and lower(email) = ${email} and status = 'pending' and "expiresAt" > ${new Date(now()).toISOString()}`.execute(db.kysely);
        if (Number(rows[0]?.n ?? 0) === 0) {
          throw new APIError("FORBIDDEN", { message: "Ask an admin to invite you first, then open the link in the invitation." });
        }
      }),
    },

    plugins: [
      organization({
        ac,
        roles,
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
              s.insertInto("sites", {
                id: crypto.randomUUID(),
                name: "Main",
                time_zone: cfg.defaultTimeZone ?? "Europe/Brussels",
                establishment_number: null,
                has_registered_till: 0,
                business_day_starts_minute: 300,
                archived_at: null,
                created_at: now(),
              }).execute(),
            );
          },
        },
        sendInvitationEmail: async (data) => {
          await cfg.sendInvitation?.({
            email: data.email,
            inviterName: data.inviter.user.name,
            companyName: data.organization.name,
            role: data.role,
            url: `${cfg.baseURL}/accept-invitation/${data.id}`,
          });
        },
      }),
      twoFactor({ issuer: "Foodcost", schema: { twoFactor: { modelName: "two_factors" } } }),
      ...(cfg.breachedPasswordCheck ? [haveIBeenPwned()] : []),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(cfg: AuthConfig) {
  return betterAuth(authOptions(cfg));
}
export type Auth = ReturnType<typeof createAuth>;

/** Creates or updates Better Auth's tables. Run after the app's own migrations. */
export async function migrateAuth(cfg: AuthConfig): Promise<void> {
  const { runMigrations } = await getMigrations(authOptions(cfg));
  await runMigrations();
}
