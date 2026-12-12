import type { CompanyScope } from "@foodcost/db";
import type { ChangeKind, PublishedPayload } from "./publish.ts";
import { forStaff, type Told } from "./shifts.ts";

/*
 * Notices: what a publish told one person, and their "seen". Both are read from the events: a publish is a
 * `roster.published` event, a person's confirmation a `roster.seen` event that names it. Nothing is stored twice.
 */
export interface Notice {
  /** The publish this is about. */
  eventId: string;
  at: number;
  siteId: string;
  from: string;
  to: string;
  /** Only the changes that are about this person: a shift they got, lost, or that changed. */
  changes: { shiftId: string; kind: ChangeKind; before: Told | null; after: Told | null }[];
  seenAt: number | null;
}
interface SeenPayload {
  publishId: string;
  staffId: string;
}
const parse = <T>(json: string): T | null => {
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
};
/** How far back notices go: the last publishes of the business. */
const LOOK_BACK = 300;

async function events(scope: CompanyScope, type: string, limit: number) {
  return scope
    .selectFrom("events")
    .select(["id", "site_id", "payload", "at"])
    .where("type", "=", type)
    .orderBy("seq", "desc")
    .limit(limit)
    .execute();
}
async function seenMap(scope: CompanyScope): Promise<Map<string, number>> {
  const seen = new Map<string, number>();
  for (const e of await events(scope, "roster.seen", LOOK_BACK * 20)) {
    const p = parse<SeenPayload>(e.payload);
    if (p && !seen.has(`${p.publishId}|${p.staffId}`)) seen.set(`${p.publishId}|${p.staffId}`, Number(e.at));
  }
  return seen;
}
const about = (c: { before: Told | null; after: Told | null }, staffId: string) =>
  c.before?.staffId === staffId || c.after?.staffId === staffId;

/** What the last publishes told this person, newest first. */
export async function myNotices(scope: CompanyScope, staffId: string, opts: { limit?: number } = {}): Promise<Notice[]> {
  const seen = await seenMap(scope);
  const out: Notice[] = [];
  for (const e of await events(scope, "roster.published", LOOK_BACK)) {
    const p = parse<PublishedPayload>(e.payload);
    const changes = p?.changes.filter((c) => about(c, staffId)) ?? [];
    if (!p || changes.length === 0) continue;
    out.push({
      eventId: e.id,
      at: Number(e.at),
      siteId: p.siteId,
      from: p.from,
      to: p.to,
      changes: changes.map((c) => ({ ...c, before: c.before && forStaff(c.before), after: c.after && forStaff(c.after) })),
      seenAt: seen.get(`${e.id}|${staffId}`) ?? null,
    });
    if (out.length >= (opts.limit ?? 20)) break;
  }
  return out;
}

/** The person confirms they saw what a publish told them. Saying it twice is once. */
export async function markSeen(
  scope: CompanyScope,
  input: { eventId: string; staffId: string; userId: string | null },
  now = Date.now(),
): Promise<{ seenAt: number }> {
  const notice = (await myNotices(scope, input.staffId, { limit: LOOK_BACK })).find((n) => n.eventId === input.eventId);
  // A publish that told this person nothing has nothing to confirm.
  if (!notice) return { seenAt: now };
  if (notice.seenAt !== null) return { seenAt: notice.seenAt };
  const payload: SeenPayload = { publishId: input.eventId, staffId: input.staffId };
  await scope
    .insertInto("events", {
      id: crypto.randomUUID(),
      site_id: notice.siteId,
      device_id: null,
      device_seq: null,
      user_id: input.userId,
      type: "roster.seen",
      business_date: notice.from,
      training: 0,
      payload: JSON.stringify(payload),
      at: now,
      recorded_at: now,
    })
    .execute();
  return { seenAt: now };
}

export interface PublishView {
  eventId: string;
  at: number;
  from: string;
  to: string;
  /** Everyone the publish told something, and when they confirmed it. */
  people: { staffId: string; seenAt: number | null }[];
}
/** A site's last publishes with who has seen them, newest first, for planners. */
export async function publishes(scope: CompanyScope, siteId: string, opts: { limit?: number } = {}): Promise<PublishView[]> {
  const seen = await seenMap(scope);
  const out: PublishView[] = [];
  for (const e of await events(scope, "roster.published", LOOK_BACK)) {
    if (e.site_id !== siteId) continue;
    const p = parse<PublishedPayload>(e.payload);
    if (!p) continue;
    const ids = new Set<string>();
    for (const c of p.changes) for (const t of [c.before, c.after]) if (t?.staffId) ids.add(t.staffId);
    out.push({
      eventId: e.id,
      at: Number(e.at),
      from: p.from,
      to: p.to,
      people: [...ids].sort().map((staffId) => ({ staffId, seenAt: seen.get(`${e.id}|${staffId}`) ?? null })),
    });
    if (out.length >= (opts.limit ?? 5)) break;
  }
  return out;
}
