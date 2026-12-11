import { createHash, randomBytes } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "@foodcost/db";

/**
 * Personal API tokens for /api/v1. A token belongs to one person in one
 * company and can do what that person's role there allows, looked up on every
 * request: change their role and the token follows; remove them and it stops.
 * "read" tokens only read. Shown once; only the SHA-256 is kept.
 */
export type ApiScope = "read" | "write";
export const API_TOKEN_PREFIX = "fct_";
export const MAX_TOKENS_PER_PERSON = 25;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export class ApiTokenError extends Error {
  readonly field: string | null;
  constructor(message: string, field: string | null = null) {
    super(message);
    this.field = field;
  }
}

export interface ApiTokenView {
  id: string;
  name: string;
  scope: ApiScope;
  prefix: string;
  userId: string;
  owner: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
}
export interface ApiIdentity {
  tokenId: string;
  tokenName: string;
  companyId: string;
  userId: string;
  email: string;
  role: string;
  scope: ApiScope;
}

export async function createApiToken(
  db: Db,
  input: { companyId: string; userId: string; name: unknown; scope: unknown; expiresInDays?: unknown },
  now: number = Date.now(),
): Promise<{ token: string; view: ApiTokenView }> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 80) throw new ApiTokenError("Give the token a name of 1 to 80 characters, such as what will use it.", "name");
  if (input.scope !== "read" && input.scope !== "write")
    throw new ApiTokenError("Choose whether the token may only read, or also change things.", "scope");
  let expiresAt: number | null = null;
  if (input.expiresInDays != null && input.expiresInDays !== "") {
    const days = Number(input.expiresInDays);
    if (!Number.isInteger(days) || days < 1 || days > 730)
      throw new ApiTokenError("Expiry must be 1 to 730 days, or never.", "expiresInDays");
    expiresAt = now + days * 86_400_000;
  }
  const { rows } = await sql<{ n: number | string }>`
    select count(*) as n from api_tokens where company_id = ${input.companyId} and user_id = ${input.userId} and revoked_at is null`.execute(
    db.kysely,
  );
  if (Number(rows[0]?.n ?? 0) >= MAX_TOKENS_PER_PERSON)
    throw new ApiTokenError(`You already have ${MAX_TOKENS_PER_PERSON} tokens here. Revoke one you no longer use.`);
  const token = API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const prefix = token.slice(0, API_TOKEN_PREFIX.length + 6);
  await db.kysely
    .insertInto("api_tokens")
    .values({
      id,
      token_hash: hash(token),
      prefix,
      company_id: input.companyId,
      user_id: input.userId,
      name,
      scope: input.scope,
      created_at: now,
      last_used_at: null,
      expires_at: expiresAt,
      revoked_at: null,
    })
    .execute();
  return {
    token,
    view: { id, name, scope: input.scope, prefix, userId: input.userId, owner: null, createdAt: now, lastUsedAt: null, expiresAt },
  };
}

/** A company's live tokens; only one person's when userId is given. Expired ones are listed until revoked, so people see why a script stopped. */
export async function listApiTokens(db: Db, companyId: string, opts: { userId?: string } = {}): Promise<ApiTokenView[]> {
  const { rows } = await sql<{
    id: string;
    name: string;
    scope: ApiScope;
    prefix: string;
    user_id: string;
    email: string | null;
    created_at: number | string;
    last_used_at: number | string | null;
    expires_at: number | string | null;
  }>`
    select t.id, t.name, t.scope, t.prefix, t.user_id, u.email, t.created_at, t.last_used_at, t.expires_at
    from api_tokens t left join users u on u.id = t.user_id
    where t.company_id = ${companyId} and t.revoked_at is null ${opts.userId ? sql`and t.user_id = ${opts.userId}` : sql``}
    order by t.created_at desc`.execute(db.kysely);
  const n = (v: number | string | null) => (v == null ? null : Number(v));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    scope: r.scope,
    prefix: r.prefix,
    userId: r.user_id,
    owner: r.email,
    createdAt: Number(r.created_at),
    lastUsedAt: n(r.last_used_at),
    expiresAt: n(r.expires_at),
  }));
}

/** Revokes a token of this company (only one of userId's own when given). False when there is no such live token. */
export async function revokeApiToken(
  db: Db,
  companyId: string,
  id: string,
  opts: { userId?: string } = {},
  now: number = Date.now(),
): Promise<boolean> {
  let q = db.kysely
    .updateTable("api_tokens")
    .set({ revoked_at: now })
    .where("id", "=", id)
    .where("company_id", "=", companyId)
    .where("revoked_at", "is", null);
  if (opts.userId) q = q.where("user_id", "=", opts.userId);
  const r = await q.executeTakeFirst();
  return Number(r.numUpdatedRows ?? 0) > 0;
}

/** The person and role a token stands for, or null for an unknown, revoked or expired token, or one whose person left the company. */
export async function verifyApiToken(db: Db, token: string, now: number = Date.now()): Promise<ApiIdentity | null> {
  if (!token.startsWith(API_TOKEN_PREFIX) || token.length > 100) return null;
  const row = await db.kysely
    .selectFrom("api_tokens")
    .selectAll()
    .where("token_hash", "=", hash(token))
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (!row || (row.expires_at != null && Number(row.expires_at) <= now)) return null;
  const { rows } = await sql<{ role: string; email: string }>`
    select m.role, u.email from memberships m join users u on u.id = m."userId"
    where m."userId" = ${row.user_id} and m."organizationId" = ${row.company_id}`.execute(db.kysely);
  if (!rows[0]) return null;
  if (row.last_used_at == null || now - Number(row.last_used_at) > 60_000) {
    await db.kysely.updateTable("api_tokens").set({ last_used_at: now }).where("id", "=", row.id).execute();
  }
  return {
    tokenId: row.id,
    tokenName: row.name,
    companyId: row.company_id,
    userId: row.user_id,
    email: rows[0].email,
    role: rows[0].role,
    scope: row.scope === "write" ? "write" : "read",
  };
}
