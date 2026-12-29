import { createHash, randomBytes, randomUUID } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * Partners calling in (ADR 0049, phase 5): a key an owner makes for one partner at one site, so the partner can put an order in the
 * kitchen. The key is `<company id>.<32 characters>`, shown once; only its SHA-256 is kept. Every key has its own limits and a list of
 * things it may do. A key is closed by revoking it, and stops working at once when its partner is switched off or taken away.
 */
export const TOKEN_SCOPES = ["orders.create"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const TOKENS_MAX = 10;
export const LIMITS = {
  ordersPerHour: { start: 30, most: 600 },
  linesMax: { start: 20, most: 60 },
  aheadDays: { start: 7, most: 90 },
} as const;

export interface PartnerToken {
  id: string;
  partnerId: string;
  siteId: string;
  label: string;
  lastChars: string;
  scopes: TokenScope[];
  ordersPerHour: number;
  linesMax: number;
  aheadDays: number;
  createdAt: number;
  lastUsedAt: number | null;
  revoked: boolean;
}

interface Row {
  id: string;
  partner_id: string;
  site_id: string;
  label: string;
  last_chars: string;
  scopes: string;
  orders_per_hour: number;
  lines_max: number;
  ahead_days: number;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}
const COLUMNS = [
  "id",
  "partner_id",
  "site_id",
  "label",
  "last_chars",
  "scopes",
  "orders_per_hour",
  "lines_max",
  "ahead_days",
  "created_at",
  "last_used_at",
  "revoked_at",
] as const;

const scopesOf = (text: string): TokenScope[] => {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? TOKEN_SCOPES.filter((s) => v.includes(s)) : [];
  } catch {
    return [];
  }
};
const view = (r: Row): PartnerToken => ({
  id: r.id,
  partnerId: r.partner_id,
  siteId: r.site_id,
  label: r.label,
  lastChars: r.last_chars,
  scopes: scopesOf(r.scopes),
  ordersPerHour: r.orders_per_hour,
  linesMax: r.lines_max,
  aheadDays: r.ahead_days,
  createdAt: Number(r.created_at),
  lastUsedAt: r.last_used_at == null ? null : Number(r.last_used_at),
  revoked: r.revoked_at != null,
});

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Splits a key into the company it belongs to and its secret part; null when it is not shaped like one. */
export const splitToken = (token: string): { companyId: string; secret: string } | null => {
  const m = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{32})$/.exec(token);
  return m ? { companyId: m[1]!, secret: m[2]! } : null;
};

const limit = (v: unknown, what: keyof typeof LIMITS, label: string): number => {
  const l = LIMITS[what];
  if (v === undefined || v === null || v === "") return l.start;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > l.most)
    throw new InputError(`${label} is a whole number from 1 to ${l.most}.`, what);
  return v;
};

export async function listTokens(scope: CompanyScope, partnerId: string): Promise<PartnerToken[]> {
  const rows = await scope
    .selectFrom("partner_tokens")
    .select([...COLUMNS])
    .where("partner_id", "=", partnerId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  return rows.map(view);
}

/** Makes a key. The token itself is answered once and never again. */
export async function makeToken(
  scope: CompanyScope,
  companyId: string,
  partnerId: string,
  input: { siteId?: unknown; label?: unknown; ordersPerHour?: unknown; linesMax?: unknown; aheadDays?: unknown },
  now: number = Date.now(),
): Promise<{ token: string; key: PartnerToken }> {
  if (!(await scope.selectFrom("partners").select("id").where("id", "=", partnerId).executeTakeFirst()))
    throw new InputError("That partner isn't here any more.");
  const label = typeof input.label === "string" ? input.label.trim().slice(0, 60) : "";
  if (!label) throw new InputError("Give the key a name, so you can tell it from the others.", "label");
  const site =
    typeof input.siteId === "string"
      ? await scope.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst()
      : undefined;
  if (!site) throw new InputError("Choose the site this key puts orders in.", "siteId");
  const live = await scope
    .selectFrom("partner_tokens")
    .select("id")
    .where("partner_id", "=", partnerId)
    .where("revoked_at", "is", null)
    .execute();
  if (live.length >= TOKENS_MAX) throw new InputError(`A partner has at most ${TOKENS_MAX} keys. Revoke one you no longer use.`);
  const ordersPerHour = limit(input.ordersPerHour, "ordersPerHour", "Orders an hour");
  const linesMax = limit(input.linesMax, "linesMax", "Lines in an order");
  const aheadDays = limit(input.aheadDays, "aheadDays", "Days ahead");
  const token = `${companyId}.${randomBytes(24).toString("base64url")}`;
  const row = {
    id: randomUUID(),
    partner_id: partnerId,
    site_id: site.id,
    label,
    token_hash: hashToken(token),
    last_chars: token.slice(-4),
    scopes: JSON.stringify(["orders.create"]),
    orders_per_hour: ordersPerHour,
    lines_max: linesMax,
    ahead_days: aheadDays,
    created_at: now,
    last_used_at: null,
    revoked_at: null,
  };
  await scope.insertInto("partner_tokens", row).execute();
  return { token, key: view(row) };
}

export async function revokeToken(scope: CompanyScope, partnerId: string, tokenId: string, now: number = Date.now()): Promise<boolean> {
  const done = await scope
    .updateTable("partner_tokens")
    .set({ revoked_at: now })
    .where("id", "=", tokenId)
    .where("partner_id", "=", partnerId)
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  return Number(done.numUpdatedRows ?? 0) > 0;
}

/**
 * The key behind a token, only while it is live: not revoked, its partner on, and the site still here. The same null for every reason, so
 * a caller learns nothing about why. Marks the moment it was last used (at most once a minute).
 */
export async function tokenFor(
  scope: CompanyScope,
  token: string,
  now: number = Date.now(),
): Promise<(PartnerToken & { partnerName: string }) | null> {
  const row = await scope
    .selectFrom("partner_tokens")
    .select([...COLUMNS])
    .where("token_hash", "=", hashToken(token))
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  // The scoped builder takes no table aliases, so the partner is read on its own.
  const partner = row
    ? await scope.selectFrom("partners").select(["name", "enabled"]).where("id", "=", row.partner_id).executeTakeFirst()
    : undefined;
  if (!row || !partner || partner.enabled !== 1) return null;
  if (row.last_used_at == null || now - Number(row.last_used_at) > 60_000)
    await scope.updateTable("partner_tokens").set({ last_used_at: now }).where("id", "=", row.id).execute();
  return { ...view(row), partnerName: partner.name };
}

/** The id a partner's order gets in the kitchen: the same key and reference always make the same one, so a resend books nothing twice. */
export const orderIdFor = (tokenId: string, reference: string): string =>
  `po-${createHash("sha256").update(`${tokenId}\n${reference}`).digest("hex").slice(0, 32)}`;

export const cleanReference = (v: unknown): string => {
  const ref = typeof v === "string" ? v.trim() : "";
  if (!/^[\x21-\x7e]{1,64}$/.test(ref))
    throw new InputError("Send your own reference for the order: 1 to 64 letters, digits or signs, no spaces.", "reference");
  return ref;
};

export async function ordersInLastHour(scope: CompanyScope, tokenId: string, now: number = Date.now()): Promise<number> {
  const r = await scope
    .selectFrom("partner_orders")
    .select((e) => e.fn.countAll<number>().as("n"))
    .where("token_id", "=", tokenId)
    .where("created_at", ">", now - 3_600_000)
    .executeTakeFirst();
  return Number(r?.n ?? 0);
}

export const bookedOrder = async (scope: CompanyScope, id: string): Promise<{ reference: string; tokenId: string } | null> => {
  const r = await scope.selectFrom("partner_orders").select(["reference", "token_id"]).where("id", "=", id).executeTakeFirst();
  return r ? { reference: r.reference, tokenId: r.token_id } : null;
};

export async function noteOrder(
  scope: CompanyScope,
  id: string,
  tokenId: string,
  reference: string,
  now: number = Date.now(),
): Promise<void> {
  await scope.insertInto("partner_orders", { id, token_id: tokenId, reference, created_at: now }).execute();
}
