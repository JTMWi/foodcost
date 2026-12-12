import { createRow, deleteRow, InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { addDays, dayOf, daysBetween, formatTime, parseTime, weekdayOf } from "./time.ts";

/*
 * When a person can or can't work: on one day, or every week on a weekday (from a day, until a day, or both
 * left open), all day or between two times. It is what the person says, shown to planners next to the roster;
 * it blocks nothing. Days off that were approved are `timeoff.ts`, and those do block.
 */
export const AVAILABILITY_KINDS = ["unavailable", "available"] as const;
export type AvailabilityKind = (typeof AVAILABILITY_KINDS)[number];
export interface AvailabilityView {
  id: string;
  staffId: string;
  kind: AvailabilityKind;
  /** One day, or null for every week on `weekday`. */
  day: string | null;
  weekday: number | null;
  startsOn: string | null;
  endsOn: string | null;
  /** "09:00" and "12:00", or null for the whole day. */
  start: string | null;
  end: string | null;
  startMin: number | null;
  endMin: number | null;
  note: string | null;
}
export interface AvailabilityInput {
  kind?: unknown;
  day?: unknown;
  weekday?: unknown;
  startsOn?: unknown;
  endsOn?: unknown;
  start?: unknown;
  end?: unknown;
  note?: unknown;
}
interface Row {
  id: string;
  staff_id: string;
  kind: AvailabilityKind;
  day: string | null;
  weekday: number | null;
  starts_on: string | null;
  ends_on: string | null;
  start_min: number | null;
  end_min: number | null;
  note: string | null;
}
const COLUMNS = ["id", "staff_id", "kind", "day", "weekday", "starts_on", "ends_on", "start_min", "end_min", "note"] as const;
const view = (r: Row): AvailabilityView => ({
  id: r.id,
  staffId: r.staff_id,
  kind: r.kind,
  day: r.day,
  weekday: r.weekday,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  start: r.start_min == null ? null : formatTime(r.start_min),
  end: r.end_min == null ? null : formatTime(r.end_min),
  startMin: r.start_min,
  endMin: r.end_min,
  note: r.note,
});
const empty = (v: unknown) => v == null || v === "";
/** The most entries one person keeps; old one-off days can be deleted. */
export const MAX_AVAILABILITY = 200;

export async function listAvailability(scope: CompanyScope, opts: { staffId?: string | null } = {}): Promise<AvailabilityView[]> {
  let q = scope.selectFrom("availability").select(COLUMNS);
  if (opts.staffId) q = q.where("staff_id", "=", opts.staffId);
  return ((await q.execute()) as Row[]).map(view).sort(
    (a, b) =>
      a.staffId.localeCompare(b.staffId) ||
      // Every week first, by weekday; then single days by date.
      Number(a.day !== null) - Number(b.day !== null) ||
      (a.weekday ?? 0) - (b.weekday ?? 0) ||
      (a.day ?? "").localeCompare(b.day ?? "") ||
      (a.startMin ?? -1) - (b.startMin ?? -1) ||
      a.id.localeCompare(b.id),
  );
}

export async function addAvailability(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  input: AvailabilityInput,
  now = Date.now(),
): Promise<AvailabilityView> {
  const person = await scope
    .selectFrom("staff")
    .select(["id", "display_name"])
    .where("id", "=", staffId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more. Choose again.", "staffId");
  if (!(AVAILABILITY_KINDS as readonly unknown[]).includes(input.kind)) throw new InputError("Choose: can't work, or can work.", "kind");
  const kind = input.kind as AvailabilityKind;
  let day: string | null = null;
  let weekday: number | null = null;
  let startsOn: string | null = null;
  let endsOn: string | null = null;
  if (!empty(input.day)) {
    if (!empty(input.weekday)) throw new InputError("Choose one day or a day of the week, not both.", "weekday");
    day = dayOf(input.day, "day");
  } else {
    if (typeof input.weekday !== "number" || !Number.isInteger(input.weekday) || input.weekday < 0 || input.weekday > 6)
      throw new InputError("Choose a day, or a day of the week.", "day");
    weekday = input.weekday;
    startsOn = empty(input.startsOn) ? null : dayOf(input.startsOn, "startsOn");
    endsOn = empty(input.endsOn) ? null : dayOf(input.endsOn, "endsOn");
    if (startsOn && endsOn && endsOn < startsOn) throw new InputError("The last day can't be before the first.", "endsOn");
  }
  let startMin: number | null = null;
  let endMin: number | null = null;
  if (!empty(input.start) || !empty(input.end)) {
    startMin = parseTime(input.start, "start");
    endMin = parseTime(input.end, "end");
    // Like a shift: an end at or before the start is on the next day.
    if (endMin <= startMin) endMin += 1440;
  }
  const note = String(input.note ?? "").trim() || null;
  if (note && note.length > 200) throw new InputError("Keep the note under 200 characters.", "note");
  const have = await scope.selectFrom("availability").select("id").where("staff_id", "=", staffId).execute();
  if (have.length >= MAX_AVAILABILITY) throw new InputError("That is a lot of entries. Delete some old ones first.", "day");
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "availability",
    {
      id,
      staff_id: staffId,
      kind,
      day,
      weekday,
      starts_on: startsOn,
      ends_on: endsOn,
      start_min: startMin,
      end_min: endMin,
      note,
      created_at: now,
    },
    `When ${person.display_name} can work`,
  );
  return (await listAvailability(scope, { staffId })).find((a) => a.id === id)!;
}

/** Deletes an entry. With `staffId` only when it is that person's: someone deleting their own. */
export async function removeAvailability(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  opts: { staffId?: string } = {},
): Promise<void> {
  const row = await scope.selectFrom("availability").select(["id", "staff_id"]).where("id", "=", id).executeTakeFirst();
  if (!row || (opts.staffId && row.staff_id !== opts.staffId)) throw new InputError("That entry was already deleted.", "id");
  await deleteRow(scope, ctx, "availability", id, "When someone can work");
}

/** Whether an entry is about a day. */
export function appliesOn(a: Pick<AvailabilityView, "day" | "weekday" | "startsOn" | "endsOn">, day: string): boolean {
  if (a.day !== null) return a.day === day;
  return a.weekday === weekdayOf(day) && (a.startsOn === null || day >= a.startsOn) && (a.endsOn === null || day <= a.endsOn);
}
export interface DayMark {
  staffId: string;
  day: string;
  kind: AvailabilityKind;
  startMin: number | null;
  endMin: number | null;
  note: string | null;
}
/** What people said about each day from `from` to `to`, one mark per entry and day. */
export function marksOf(entries: AvailabilityView[], from: string, to: string): DayMark[] {
  const out: DayMark[] = [];
  for (let i = 0; i <= daysBetween(from, to); i++) {
    const day = addDays(from, i);
    for (const a of entries)
      if (appliesOn(a, day)) out.push({ staffId: a.staffId, day, kind: a.kind, startMin: a.startMin, endMin: a.endMin, note: a.note });
  }
  return out;
}
export async function marksBetween(scope: CompanyScope, from: string, to: string): Promise<DayMark[]> {
  return marksOf(await listAvailability(scope), from, to);
}
/** Whether a "can't work" mark is in the way of a shift on that day: the whole day, or times that overlap. */
export function inTheWay(mark: Pick<DayMark, "kind" | "startMin" | "endMin">, shift: { startMin: number; endMin: number }): boolean {
  if (mark.kind !== "unavailable") return false;
  if (mark.startMin === null || mark.endMin === null) return true;
  return mark.startMin < shift.endMin && shift.startMin < mark.endMin;
}
