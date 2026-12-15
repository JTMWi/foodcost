import { queueRosterMails } from "./mailbox.ts";
import { queueRosterPushes } from "./pushbox.ts";
import { InputError, type CompanyScope } from "@foodcost/db";
import { rangeOf, readTold, shiftRows, toldOf, viewOf, type ShiftRow, type ShiftView, type Told } from "./shifts.ts";

/*
 * Publishing (ADR 0019): the moment staff are told. Between two days at one site, every shift that is new,
 * changed or taken off since staff last heard becomes what they are told, and one `roster.published` event keeps
 * exactly what was told to whom and when. Events are never changed, so that is the dated record of the roster
 * and of every later change to it. Publishing can't be undone; a mistake is corrected and published again.
 */
export type ChangeKind = "new" | "changed" | "removed";
export interface PendingChange {
  kind: ChangeKind;
  shift: ShiftView;
}
const kindOf = (v: ShiftView): ChangeKind | null =>
  v.state === "never" ? "new" : v.state === "changed" ? "changed" : v.state === "removed" ? "removed" : null;

/** What a publish of these days would tell staff. */
export async function pendingChanges(scope: CompanyScope, opts: { siteId: string; from: string; to: string }): Promise<PendingChange[]> {
  return (await shiftRows(scope, opts)).flatMap((r) => {
    const shift = viewOf(r);
    const kind = kindOf(shift);
    return kind ? [{ kind, shift }] : [];
  });
}

export interface Published {
  eventId: string | null;
  new: number;
  changed: number;
  removed: number;
  /** The people who have something new to see: before and after of each change. */
  staffIds: string[];
}
export interface PublishedPayload {
  siteId: string;
  from: string;
  to: string;
  changes: { shiftId: string; kind: ChangeKind; before: Told | null; after: Told | null }[];
}

export async function publish(
  scope: CompanyScope,
  input: { siteId?: unknown; from?: unknown; to?: unknown; only?: readonly string[] },
  by: { userId: string | null; productName?: string },
  now = Date.now(),
): Promise<Published> {
  const siteId = input.siteId == null || input.siteId === "" ? null : String(input.siteId);
  if (!siteId) throw new InputError("Choose the site.", "siteId");
  const site = await scope.selectFrom("sites").select(["id", "time_zone"]).where("id", "=", siteId).executeTakeFirst();
  if (!site) throw new InputError("That site isn't in the list any more. Choose again.", "siteId");
  const { from, to } = rangeOf(input.from, input.to);
  const only = input.only ? new Set(input.only) : null;
  const rows = (await shiftRows(scope, { siteId, from, to })).filter((r) => !only || only.has(r.id));
  const changes: PublishedPayload["changes"] = [];
  const staff = new Set<string>();
  const count = { new: 0, changed: 0, removed: 0 };
  for (const r of rows as ShiftRow[]) {
    const kind = kindOf(viewOf(r));
    if (!kind) continue;
    const before = readTold(r.told);
    const after = kind === "removed" ? null : toldOf(r);
    // Not through the change history: being told can't be undone.
    if (kind === "removed") await scope.deleteFrom("shifts").where("id", "=", r.id).execute();
    else
      await scope
        .updateTable("shifts")
        .set({ told: JSON.stringify(after) })
        .where("id", "=", r.id)
        .execute();
    changes.push({ shiftId: r.id, kind, before, after });
    count[kind]++;
    for (const t of [before, after]) if (t?.staffId) staff.add(t.staffId);
  }
  if (changes.length === 0) return { eventId: null, ...count, staffIds: [] };
  const eventId = crypto.randomUUID();
  const payload: PublishedPayload = { siteId, from, to, changes };
  await scope
    .insertInto("events", {
      id: eventId,
      site_id: siteId,
      device_id: null,
      device_seq: null,
      user_id: by.userId,
      type: "roster.published",
      business_date: from,
      training: 0,
      payload: JSON.stringify(payload),
      at: now,
      recorded_at: now,
    })
    .execute();
  await queueRosterMails(scope, eventId, payload, by.productName ?? "Shifty", now);
  await queueRosterPushes(scope, eventId, payload, now);
  return { eventId, ...count, staffIds: [...staff].sort() };
}

/** What staff have been told for these days: published shifts as published, whatever the planners changed since. */
export async function toldShifts(
  scope: CompanyScope,
  opts: { from: string; to: string; siteId?: string | null; staffId?: string | null },
): Promise<(Told & { id: string })[]> {
  // A shift moved to another day is still told on its old day, so look a little wider than asked.
  const rows = await scope.selectFrom("shifts").select(["id", "told"]).where("told", "is not", null).execute();
  return rows
    .flatMap((r) => {
      const told = readTold(r.told);
      return told ? [{ id: r.id, ...told }] : [];
    })
    .filter(
      (t) =>
        t.day >= opts.from &&
        t.day <= opts.to &&
        (!opts.siteId || t.siteId === opts.siteId) &&
        (!opts.staffId || t.staffId === opts.staffId),
    )
    .sort((a, b) => a.day.localeCompare(b.day) || a.startMin - b.startMin || a.id.localeCompare(b.id));
}
