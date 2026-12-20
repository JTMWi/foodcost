import { createHash, randomBytes } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { answerQuote, latestVersion } from "./quotes.ts";

/*
 * The customer's address for a quote (ADR 0038, phase Q2), the same idea as the calendar address (ADR 0026): the address holds a random
 * secret and only its hash is kept, so a copy of the database opens nothing; making a new address ends the old one, and an unknown, replaced
 * or removed one gets the same plain answer. The page shows the latest version that was sent, never a cost and never a draft.
 */
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** Whether the quote has an address, and since when; never the address itself. */
export async function linkOf(scope: CompanyScope, quoteId: string): Promise<{ exists: boolean; createdAt: number | null }> {
  const row = await scope.selectFrom("quote_links").select("created_at").where("quote_id", "=", quoteId).executeTakeFirst();
  return { exists: Boolean(row), createdAt: row ? Number(row.created_at) : null };
}

/** A new address for a quote that was sent; the old one stops working. Shown once: the business id, a dot, then the secret. */
export async function makeLink(scope: CompanyScope, companyId: string, quoteId: string, now = Date.now()): Promise<{ token: string }> {
  const quote = await scope.selectFrom("quotes").select(["id", "status"]).where("id", "=", quoteId).executeTakeFirst();
  if (!quote) throw new InputError("That quote is gone.");
  if (!(await latestVersion(scope, quoteId))) throw new InputError("Send the quote first. The address shows the version that was sent.");
  if (quote.status === "withdrawn") throw new InputError("This quote was withdrawn.");
  const secret = randomBytes(32).toString("base64url");
  await scope.deleteFrom("quote_links").where("quote_id", "=", quoteId).execute();
  await scope
    .insertInto("quote_links", { id: crypto.randomUUID(), quote_id: quoteId, secret_hash: hash(secret), created_at: now })
    .execute();
  return { token: `${companyId}.${secret}` };
}
export async function removeLink(scope: CompanyScope, quoteId: string): Promise<void> {
  await scope.deleteFrom("quote_links").where("quote_id", "=", quoteId).execute();
}
/** "<business id>.<secret>" split, or null when it can't be one. */
export function splitQuoteToken(token: string): { companyId: string; secret: string } | null {
  const m = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/.exec(token);
  return m ? { companyId: m[1]!, secret: m[2]! } : null;
}

export type PageState = "open" | "accepted" | "declined" | "expired" | "withdrawn" | "closed";
export interface QuotePage {
  quoteId: string;
  /** What the customer reads: the version's snapshot, as it was sent. */
  snapshot: Record<string, unknown>;
  version: number;
  state: PageState;
  answered: { answer: "accepted" | "declined"; name: string; at: number } | null;
  /** True when a newer version was sent after the one the customer is reading (never: the page shows the latest). */
  sentAt: number;
}

async function rowOf(scope: CompanyScope, secret: string) {
  const link = await scope.selectFrom("quote_links").select("quote_id").where("secret_hash", "=", hash(secret)).executeTakeFirst();
  if (!link) return null;
  const q = await scope.selectFrom("quotes").select(["id", "status", "valid_until"]).where("id", "=", link.quote_id).executeTakeFirst();
  return q ?? null;
}

/** What a secret opens: the latest sent version and where it stands, or null for an address that is unknown, replaced or removed. */
export async function pageOf(scope: CompanyScope, secret: string, today: string): Promise<QuotePage | null> {
  const q = await rowOf(scope, secret);
  if (!q) return null;
  const v = await latestVersion(scope, q.id);
  if (!v) return null;
  const a = await scope.selectFrom("quote_answers").selectAll().where("version_id", "=", v.id).executeTakeFirst();
  let state: PageState = "open";
  if (a) state = a.answer;
  else if (q.status === "withdrawn") state = "withdrawn";
  else if (q.status === "done") state = "closed";
  else if (q.valid_until && q.valid_until < today) state = "expired";
  return {
    quoteId: q.id,
    snapshot: JSON.parse(v.snapshot) as Record<string, unknown>,
    version: v.number,
    state,
    answered: a ? { answer: a.answer, name: a.name, at: Number(a.answered_at) } : null,
    sentAt: Number(v.sent_at),
  };
}

/** The customer's yes or no, from the page. Only an open quote can be answered, once per version. */
export async function answerFromLink(
  scope: CompanyScope,
  secret: string,
  input: { answer?: unknown; name?: unknown; message?: unknown },
  today: string,
  now = Date.now(),
): Promise<{ quoteId: string; answer: "accepted" | "declined" }> {
  const q = await rowOf(scope, secret);
  if (!q) throw new InputError("This address is not valid.");
  const answer = await answerQuote(scope, q.id, input, { userId: null, source: "link" }, today, now);
  return { quoteId: q.id, answer };
}
