import { randomBytes, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { InputError, isPrivateIp, type CompanyScope, type Sealer } from "@foodcost/db";

/**
 * Partners (ADR 0049, phase 1): outside programs a business chose to tell about what happens. Only tell hooks: the partner is told
 * after the fact and can change nothing here. Nothing about a person is sent, only ids, amounts and counts.
 */
export const PARTNER_EVENTS = ["order.sent", "order.ready", "sale.closed", "cash.counted", "ticket.live"] as const;
export type PartnerEvent = (typeof PARTNER_EVENTS)[number];

/** The questions a till may ask a partner (phase 3, ask hooks); the till contract's `HOOK_KINDS` are the same three words. */
export const HOOK_KINDS = ["lookup", "discount", "payment"] as const;
export type HookKind = (typeof HOOK_KINDS)[number];
export interface Hook {
  /** Made by the server when the hook is added; a till sends it back in its ask. */
  id: string;
  kind: HookKind;
  /** What the person at the till sees on the button. */
  label: string;
  /** True: a hub does not go on without an answer (a payment then offers other ways). Left false, a partner that is down is simply skipped. */
  mustAnswer: boolean;
}
export const HOOKS_MAX = 5;

export const PARTNERS_MAX = 20;
/** After a new secret, the old one still signs for this long, so the partner can change over without missing a message. */
export const OVERLAP_MS = 24 * 3_600_000;

export interface Partner {
  id: string;
  name: string;
  /** The address with the path; never shown with a secret in it, as there is none. */
  url: string;
  events: PartnerEvent[];
  /** Sites the partner hears about, or null for every site. */
  siteIds: string[] | null;
  /** What a till may ask this partner while a sale goes on; empty: nothing. */
  hooks: Hook[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface PartnerRow {
  id: string;
  name: string;
  url: string;
  events: string;
  site_ids: string | null;
  hooks: string | null;
  enabled: number;
  created_at: number;
  updated_at: number;
}

const list = (text: string | null): string[] => {
  try {
    const v = JSON.parse(text ?? "null");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
export const hooksOf = (text: string | null): Hook[] => {
  try {
    const v = JSON.parse(text ?? "[]");
    return Array.isArray(v)
      ? v.flatMap((h): Hook[] =>
          h &&
          typeof h.id === "string" &&
          (HOOK_KINDS as readonly string[]).includes(h.kind) &&
          typeof h.label === "string" &&
          typeof h.mustAnswer === "boolean"
            ? [{ id: h.id, kind: h.kind as HookKind, label: h.label, mustAnswer: h.mustAnswer }]
            : [],
        )
      : [];
  } catch {
    return [];
  }
};
export const viewOf = (r: PartnerRow): Partner => ({
  id: r.id,
  name: r.name,
  url: r.url,
  events: list(r.events).filter((e): e is PartnerEvent => (PARTNER_EVENTS as readonly string[]).includes(e)),
  siteIds: r.site_ids === null ? null : list(r.site_ids),
  hooks: hooksOf(r.hooks),
  enabled: r.enabled === 1,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

/** The address a partner is called at: https only, no sign-in inside the address, no private address typed as a number. */
export function cleanUrl(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new InputError("Type the partner's address as a whole web address, starting with https://.", "url");
  }
  if (u.protocol !== "https:") throw new InputError("A partner is called over https only. The address must start with https://.", "url");
  if (u.username || u.password) throw new InputError("Leave the user name and password out of the address.", "url");
  if (u.hash) throw new InputError("Leave the part after # out of the address.", "url");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || (isIP(host) !== 0 && isPrivateIp(host)))
    throw new InputError("That address is on a private network, which isn't allowed.", "url");
  if (text.length > 400) throw new InputError("That address is too long.", "url");
  return u.toString();
}
export function cleanName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!name) throw new InputError("Give the partner a name.", "name");
  if (name.length > 80) throw new InputError("Keep the name to 80 letters.", "name");
  return name;
}
export function cleanEvents(value: unknown): PartnerEvent[] {
  if (!Array.isArray(value) || value.some((e) => typeof e !== "string"))
    throw new InputError("Pick what the partner is told about.", "events");
  const wanted = [...new Set(value as string[])];
  const bad = wanted.find((e) => !(PARTNER_EVENTS as readonly string[]).includes(e));
  if (bad) throw new InputError(`"${bad.slice(0, 40)}" is not something a partner can be told about.`, "events");
  if (wanted.length === 0) throw new InputError("Pick at least one thing the partner is told about.", "events");
  return PARTNER_EVENTS.filter((e) => wanted.includes(e));
}
/** The hooks as typed: a new one has no id yet and gets one; an id that is already here stays, so the till's settings do not change under it. */
export function cleanHooks(value: unknown, before: Hook[] = []): Hook[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) throw new InputError("Say what the till may ask this partner.", "hooks");
  if (value.length > HOOKS_MAX) throw new InputError(`A partner can have ${HOOKS_MAX} questions at most.`, "hooks");
  const known = new Set(before.map((h) => h.id));
  const used = new Set<string>();
  return value.map((raw): Hook => {
    const h = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    if (typeof h.kind !== "string" || !(HOOK_KINDS as readonly string[]).includes(h.kind))
      throw new InputError("Pick what the till asks: a lookup, a discount or a payment.", "hooks");
    const label = typeof h.label === "string" ? h.label.replace(/\s+/g, " ").trim() : "";
    if (!label) throw new InputError("Give each question a name the person at the till can read.", "hooks");
    if (label.length > 40) throw new InputError("Keep a question's name to 40 letters.", "hooks");
    if (h.mustAnswer !== undefined && typeof h.mustAnswer !== "boolean")
      throw new InputError("Say whether an answer is required.", "hooks");
    const id = typeof h.id === "string" && known.has(h.id) && !used.has(h.id) ? h.id : randomUUID();
    used.add(id);
    return { id, kind: h.kind as HookKind, label, mustAnswer: h.mustAnswer === true };
  });
}
async function cleanSites(scope: CompanyScope, value: unknown): Promise<string[] | null> {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.some((s) => typeof s !== "string"))
    throw new InputError("Pick the sites the partner hears about.", "siteIds");
  const ids = [...new Set(value as string[])];
  if (ids.length === 0) return null;
  const known = new Set((await scope.selectFrom("sites").select("id").where("archived_at", "is", null).execute()).map((s) => s.id));
  if (ids.some((id) => !known.has(id))) throw new InputError("One of those sites isn't here any more.", "siteIds");
  return ids;
}

export const newSecret = (): string => `whsec_${randomBytes(32).toString("base64url")}`;
const context = (id: string, which: "secret" | "previous") =>
  `partners.${which === "secret" ? "secret_sealed" : "previous_secret_sealed"}:${id}`;

export async function listPartners(scope: CompanyScope): Promise<Partner[]> {
  const rows = await scope
    .selectFrom("partners")
    .select(["id", "name", "url", "events", "site_ids", "hooks", "enabled", "created_at", "updated_at"])
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  return rows.map(viewOf);
}

/** Adds a partner and answers its secret, the only time it is shown. */
export async function addPartner(
  scope: CompanyScope,
  sealer: Sealer,
  input: { name?: unknown; url?: unknown; events?: unknown; siteIds?: unknown; hooks?: unknown },
  now = Date.now(),
): Promise<{ partner: Partner; secret: string }> {
  const name = cleanName(input.name);
  const url = cleanUrl(input.url);
  const events = cleanEvents(input.events);
  const siteIds = await cleanSites(scope, input.siteIds);
  const hooks = cleanHooks(input.hooks);
  const have = await scope.selectFrom("partners").select("id").execute();
  if (have.length >= PARTNERS_MAX) throw new InputError(`A business can have ${PARTNERS_MAX} partners. Remove one first.`);
  const id = randomUUID();
  const secret = newSecret();
  await scope
    .insertInto("partners", {
      id,
      name,
      url,
      secret_sealed: sealer.seal(secret, context(id, "secret")),
      previous_secret_sealed: null,
      previous_until: null,
      events: JSON.stringify(events),
      site_ids: siteIds ? JSON.stringify(siteIds) : null,
      hooks: hooks.length ? JSON.stringify(hooks) : null,
      enabled: 1,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return { partner: { id, name, url, events, siteIds, hooks, enabled: true, createdAt: now, updatedAt: now }, secret };
}

/** Changes what is given; what is left out stays. Returns null when the partner is gone. */
export async function updatePartner(
  scope: CompanyScope,
  id: string,
  input: { name?: unknown; url?: unknown; events?: unknown; siteIds?: unknown; hooks?: unknown; enabled?: unknown },
  now = Date.now(),
): Promise<Partner | null> {
  const row = await scope.selectFrom("partners").select(["id", "hooks"]).where("id", "=", id).executeTakeFirst();
  if (!row) return null;
  const set: Record<string, unknown> = { updated_at: now };
  if (input.hooks !== undefined) {
    const hooks = cleanHooks(input.hooks, hooksOf(row.hooks));
    set.hooks = hooks.length ? JSON.stringify(hooks) : null;
  }
  if (input.name !== undefined) set.name = cleanName(input.name);
  if (input.url !== undefined) set.url = cleanUrl(input.url);
  if (input.events !== undefined) set.events = JSON.stringify(cleanEvents(input.events));
  if (input.siteIds !== undefined) {
    const sites = await cleanSites(scope, input.siteIds);
    set.site_ids = sites ? JSON.stringify(sites) : null;
  }
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") throw new InputError("Say whether the partner is on.", "enabled");
    set.enabled = input.enabled ? 1 : 0;
  }
  await scope.updateTable("partners").set(set).where("id", "=", id).execute();
  return (await listPartners(scope)).find((p) => p.id === id) ?? null;
}

/** A new secret, shown once; the old one keeps signing for a day so the partner can change over. Null when the partner is gone. */
export async function rotateSecret(scope: CompanyScope, sealer: Sealer, id: string, now = Date.now()): Promise<string | null> {
  const row = await scope.selectFrom("partners").select(["secret_sealed"]).where("id", "=", id).executeTakeFirst();
  if (!row) return null;
  const old = sealer.open(row.secret_sealed, context(id, "secret"));
  const secret = newSecret();
  await scope
    .updateTable("partners")
    .set({
      secret_sealed: sealer.seal(secret, context(id, "secret")),
      previous_secret_sealed: sealer.seal(old, context(id, "previous")),
      previous_until: now + OVERLAP_MS,
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
  return secret;
}

export async function removePartner(scope: CompanyScope, id: string): Promise<boolean> {
  const done = await scope.deleteFrom("partners").where("id", "=", id).executeTakeFirst();
  return Number(done?.numDeletedRows ?? 0) > 0;
}

/** The secret a message is signed with now. Opened only here, only when sending. */
export async function secretsOf(
  scope: CompanyScope,
  sealer: Sealer,
  id: string,
  now = Date.now(),
): Promise<{ current: string; previous: string | null } | null> {
  const r = await scope
    .selectFrom("partners")
    .select(["secret_sealed", "previous_secret_sealed", "previous_until"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!r) return null;
  const previous =
    r.previous_secret_sealed && r.previous_until !== null && Number(r.previous_until) > now
      ? sealer.open(r.previous_secret_sealed, context(id, "previous"))
      : null;
  return { current: sealer.open(r.secret_sealed, context(id, "secret")), previous };
}
