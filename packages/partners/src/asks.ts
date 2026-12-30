import { randomUUID } from "node:crypto";
import { withCompany, type Db, type Sealer } from "@foodcost/db";
import type { PartnerPost } from "./deliveries.ts";
import { hooksOf, secretsOf, type Hook } from "./partners.ts";
import { signatureOf, verifySignature } from "./sign.ts";

/**
 * Ask hooks (ADR 0049, phase 3): a till asks Foodcost, Foodcost asks the partner, and the answer goes back. This file is Foodcost's half.
 *
 * - The partner is asked at the address the owner typed, with the same signing as a tell message and the event `ask.<kind>`.
 * - It must answer within `ASK_WAIT_MS` with JSON signed the same way (timestamp and signature headers over `<timestamp>.<body>`, with one
 *   of its secrets): an answer that is unsigned, old, cut off or not JSON is `unavailable`, never half believed.
 * - Every failure is `unavailable`, and the till carries on without. After `BREAKER_FAILS` failures within a minute the partner is not asked
 *   for a minute, so a slow partner cannot make every sale wait. A paused partner, a removed hook and a Training sale are `unavailable` too.
 * - What comes back is cut down to what a till may use: a line of text, a whole percentage 1 to 100 for a product that is on the bill,
 *   a yes or no for a payment, a short reference. Nothing else is passed on, and a partner can change nothing here.
 */
export const ASK_WAIT_MS = 3000;
export const BREAKER_FAILS = 5;
export const BREAKER_MS = 60_000;
const ANSWER_MAX = 8000;

export interface AskInput {
  companyId: string;
  siteId: string;
  /** `Hook.id` as the till was told it. */
  hookId: string;
  query: string | null;
  lines: { code: string; name: string; quantity: number; unitPriceCents: number }[];
  totalCents: number;
  training: boolean;
}
export interface AskResult {
  /** False when the hook is not here (any more): the till is told `unavailable` and its own list is stale. */
  known: boolean;
  kind: Hook["kind"] | null;
  mustAnswer: boolean;
  status: "answered" | "unavailable";
  text: string | null;
  discounts: { code: string; percent: number }[];
  accepted: boolean | null;
  reference: string | null;
}
const none = (known: boolean, hook?: Hook): AskResult => ({
  known,
  kind: hook?.kind ?? null,
  mustAnswer: hook?.mustAnswer ?? false,
  status: "unavailable",
  text: null,
  discounts: [],
  accepted: null,
  reference: null,
});

/** The failures of each partner in the last minute, and until when it is left alone. Kept in memory: a restart gives every partner a fresh start. */
const trouble = new Map<string, { at: number[]; until: number }>();
export const resetBreakers = () => trouble.clear();
function noteFailure(partnerId: string, now: number) {
  const t = trouble.get(partnerId) ?? { at: [], until: 0 };
  t.at = [...t.at.filter((a) => now - a < BREAKER_MS), now];
  if (t.at.length >= BREAKER_FAILS) t.until = now + BREAKER_MS;
  trouble.set(partnerId, t);
}
const resting = (partnerId: string, now: number) => (trouble.get(partnerId)?.until ?? 0) > now;

const short = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim().slice(0, max);
  return t || null;
};

/** What the partner said, cut down to what a till can use. Pure. */
export function readAnswer(
  kind: Hook["kind"],
  raw: unknown,
  billCodes: ReadonlySet<string>,
): Pick<AskResult, "text" | "discounts" | "accepted" | "reference"> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  const out = {
    text: short(a.text, 120),
    discounts: [] as { code: string; percent: number }[],
    accepted: null as boolean | null,
    reference: null as string | null,
  };
  if (kind === "discount" && Array.isArray(a.discounts)) {
    const seen = new Set<string>();
    for (const d of a.discounts) {
      const x = d && typeof d === "object" ? (d as Record<string, unknown>) : {};
      if (typeof x.code !== "string" || !billCodes.has(x.code) || seen.has(x.code)) continue;
      if (typeof x.percent !== "number" || !Number.isInteger(x.percent) || x.percent < 1 || x.percent > 100) continue;
      seen.add(x.code);
      out.discounts.push({ code: x.code, percent: x.percent });
    }
  }
  if (kind === "payment") {
    // A payment is accepted only by a plain `true`; anything else, or nothing, is a no.
    out.accepted = a.accepted === true;
    out.reference = short(a.reference, 80);
  }
  return out;
}

export async function askPartner(db: Db, sealer: Sealer, post: PartnerPost, input: AskInput, now = Date.now()): Promise<AskResult> {
  if (input.training) return none(true);
  const found = await withCompany(db, input.companyId, async (s) => {
    const rows = await s
      .selectFrom("partners")
      .select(["id", "url", "hooks", "site_ids", "enabled"])
      .where("enabled", "=", 1)
      .orderBy("created_at")
      .execute();
    for (const r of rows) {
      const sites = r.site_ids === null ? null : (JSON.parse(r.site_ids) as string[]);
      if (sites && !sites.includes(input.siteId)) continue;
      const hook = hooksOf(r.hooks).find((h) => h.id === input.hookId);
      if (hook) return { partner: r, hook, secrets: await secretsOf(s, sealer, r.id, now) };
    }
    return null;
  });
  if (!found || !found.secrets) return none(false);
  const { partner, hook, secrets } = found;
  if (resting(partner.id, now)) return none(true, hook);

  const askId = `ask:${hook.kind}:${randomUUID()}`;
  const at = now;
  const data = { hookId: hook.id, query: input.query, lines: input.lines, totalCents: input.totalCents };
  const body = JSON.stringify({ id: askId, type: `ask.${hook.kind}`, at, siteId: input.siteId, data });
  // What is kept for the owner's log has no query: a card or room number is the person's, not ours to keep.
  const logged = JSON.stringify({ id: askId, type: `ask.${hook.kind}`, at, siteId: input.siteId, data: { ...data, query: null } });
  const signatures = [secrets.current, ...(secrets.previous ? [secrets.previous] : [])].map((k) => signatureOf(k, at, body)).join(", ");

  let status = 0;
  let error: string | null = null;
  let result = none(true, hook);
  try {
    const waited = await Promise.race([
      post({
        url: partner.url,
        body,
        timeoutMs: ASK_WAIT_MS,
        keep: ANSWER_MAX,
        headers: {
          "content-type": "application/json",
          "user-agent": "Foodcost-Partner-Hook/1",
          "x-foodcost-event": `ask.${hook.kind}`,
          "x-foodcost-event-id": askId,
          "x-foodcost-timestamp": String(at),
          "x-foodcost-signature": signatures,
        },
      }),
      new Promise<never>((_, no) =>
        setTimeout(() => no(new Error(`The partner did not answer in ${ASK_WAIT_MS / 1000} seconds.`)), ASK_WAIT_MS),
      ),
    ]);
    status = waited.status;
    if (status < 200 || status >= 300) throw new Error(`The partner answered ${status}.`);
    const stamp = waited.headers?.["x-foodcost-timestamp"] ?? "";
    const sig = waited.headers?.["x-foodcost-signature"] ?? "";
    if (!sig || !stamp) throw new Error("The partner's answer was not signed.");
    if (!verifySignature([secrets.current, ...(secrets.previous ? [secrets.previous] : [])], sig, Number(stamp), waited.text, Date.now()))
      throw new Error("The partner's answer was not signed with its secret, or was too old.");
    let parsed: unknown;
    try {
      parsed = JSON.parse(waited.text);
    } catch {
      throw new Error("The partner's answer was not JSON.");
    }
    const read = readAnswer(hook.kind, parsed, new Set(input.lines.map((l) => l.code)));
    if (!read) throw new Error("The partner's answer was not what a till can use.");
    result = { ...none(true, hook), status: "answered", ...read };
  } catch (e) {
    error = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 200);
    noteFailure(partner.id, now);
  }

  // The owner's log: one row per ask, written after the answer, sent or failed, never queued.
  await withCompany(db, input.companyId, (s) =>
    s
      .insertInto("partner_deliveries", {
        id: randomUUID(),
        partner_id: partner.id,
        event: `ask.${hook.kind}`,
        event_id: askId,
        body: logged,
        status: error ? "failed" : "sent",
        attempts: 1,
        next_try_at: now,
        last_status: status || null,
        last_error: error,
        created_at: now,
        sent_at: error ? null : now,
      })
      .execute(),
  ).catch(() => undefined);
  return result;
}
