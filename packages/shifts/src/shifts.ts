import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { occurrences, repeatOf, weekdaysOf, type Repeat, type RepeatInput } from "./repeat.ts";
import { addDays, dayOf, daysBetween, formatTime, parseTime, weekdayOf } from "./time.ts";

/*
 * The working roster (ADR 0019): shifts people plan, move and take away, with undo. Nothing here reaches
 * staff: what they are told is what `publish.ts` last published (`told`). A shift a person was told about is
 * not deleted when it is taken off; it is marked `removed` and goes at the next publish, so they hear of it.
 */
export interface Told {
  siteId: string;
  positionId: string | null;
  staffId: string | null;
  day: string;
  startMin: number;
  endMin: number;
  breakMin: number;
  note: string | null;
  /** Staff are not shown when it ends. */
  hideEnd: boolean;
  /** Staff may ask for it while nobody has it. */
  available: boolean;
}
export interface ShiftView extends Told {
  id: string;
  /** "18:00" and "23:30", for showing; `endMin` says whether the end is on the next day. */
  start: string;
  end: string;
  /** Planned minutes of work: the length without the break. */
  minutes: number;
  seriesId: string | null;
  /** never: not published yet; same: staff know it as it is; changed: it differs from what they were told. */
  state: "never" | "same" | "changed" | "removed";
  told: Told | null;
}
export interface ShiftInput {
  siteId?: unknown;
  positionId?: unknown;
  staffId?: unknown;
  day?: unknown;
  start?: unknown;
  end?: unknown;
  breakMinutes?: unknown;
  note?: unknown;
  hideEnd?: unknown;
  available?: unknown;
  /** Several people at once (one shift each); `staffId` is the same for one. */
  staffIds?: unknown;
  repeat?: RepeatInput | null;
}
/** Which shifts of a repeating shift a change is for. */
export const SCOPES = ["one", "following", "all"] as const;
export type Scope = (typeof SCOPES)[number];
export function scopeOf(raw: unknown): Scope {
  if (raw == null || raw === "") return "one";
  if (!(SCOPES as readonly unknown[]).includes(raw))
    throw new InputError("Choose: this shift, this and the following, or all of them.", "scope");
  return raw as Scope;
}

const COLUMNS = [
  "id",
  "site_id",
  "position_id",
  "staff_id",
  "day",
  "start_min",
  "end_min",
  "break_min",
  "note",
  "series_id",
  "told",
  "removed",
  "hide_end",
  "available",
  "created_at",
] as const;
export interface ShiftRow {
  id: string;
  site_id: string;
  position_id: string | null;
  staff_id: string | null;
  day: string;
  start_min: number;
  end_min: number;
  break_min: number;
  note: string | null;
  series_id: string | null;
  told: string | null;
  removed: number;
  hide_end: number;
  available: number;
  created_at: number;
}
export const toldOf = (r: ShiftRow): Told => ({
  siteId: r.site_id,
  positionId: r.position_id,
  staffId: r.staff_id,
  day: r.day,
  startMin: r.start_min,
  endMin: r.end_min,
  breakMin: r.break_min,
  note: r.note,
  hideEnd: r.hide_end === 1,
  available: r.available === 1,
});
/**
 * A told shift as staff get it: an open-ended shift has no end for them, so its end is set to its start and
 * `hideEnd` says why. The real end stays with the planners.
 */
export const forStaff = <T extends Told>(t: T): T => (t.hideEnd ? { ...t, endMin: t.startMin } : t);
export function readTold(json: string | null): Told | null {
  if (!json) return null;
  try {
    // What was told before these two existed: the end was shown and the shift could be asked for.
    const told = JSON.parse(json) as Told;
    return { ...told, hideEnd: told.hideEnd ?? false, available: told.available ?? true };
  } catch {
    return null;
  }
}
const sameTold = (a: Told, b: Told) => (Object.keys(a) as (keyof Told)[]).every((k) => a[k] === b[k]);
export function viewOf(r: ShiftRow): ShiftView {
  const now = toldOf(r);
  const told = readTold(r.told);
  return {
    id: r.id,
    ...now,
    start: formatTime(r.start_min),
    end: formatTime(r.end_min),
    minutes: r.end_min - r.start_min - r.break_min,
    seriesId: r.series_id,
    state: r.removed ? "removed" : !told ? "never" : sameTold(now, told) ? "same" : "changed",
    told,
  };
}
const byTime = (a: ShiftRow, b: ShiftRow) => a.day.localeCompare(b.day) || a.start_min - b.start_min || a.id.localeCompare(b.id);

export async function shiftRows(scope: CompanyScope, opts: { from: string; to: string; siteId?: string | null }): Promise<ShiftRow[]> {
  let q = scope.selectFrom("shifts").select(COLUMNS).where("day", ">=", opts.from).where("day", "<=", opts.to);
  if (opts.siteId) q = q.where("site_id", "=", opts.siteId);
  return ((await q.execute()) as ShiftRow[]).sort(byTime);
}
/** The working roster between two days (both included), as planners see it. */
export async function listShifts(scope: CompanyScope, opts: { from: string; to: string; siteId?: string | null }): Promise<ShiftView[]> {
  return (await shiftRows(scope, opts)).map(viewOf);
}
async function rowOf(scope: CompanyScope, id: string): Promise<ShiftRow> {
  const row = (await scope.selectFrom("shifts").select(COLUMNS).where("id", "=", id).executeTakeFirst()) as ShiftRow | undefined;
  if (!row) throw new InputError("That shift isn't on the roster any more.", "id");
  return row;
}
export const getShift = async (scope: CompanyScope, id: string): Promise<ShiftView> => viewOf(await rowOf(scope, id));

/** The longest a shift may be, and the most a range of days may ask for at once. */
export const MAX_SHIFT_MINUTES = 16 * 60;
export const MAX_RANGE_DAYS = 400;
export function rangeOf(from: unknown, to: unknown): { from: string; to: string } {
  const a = dayOf(from, "from");
  const b = dayOf(to, "to");
  if (b < a) throw new InputError("The last day can't be before the first.", "to");
  if (daysBetween(a, b) > MAX_RANGE_DAYS) throw new InputError("Ask for at most a year at a time.", "to");
  return { from: a, to: b };
}

interface Terms {
  site_id: string;
  position_id: string | null;
  staff_id: string | null;
  day: string;
  start_min: number;
  end_min: number;
  break_min: number;
  note: string | null;
  hide_end: number;
  available: number;
}
const idOrNull = (raw: unknown) => (raw == null || raw === "" ? null : String(raw));

/** Checks what was typed against the business's own lists. `base` fills what a change leaves out. */
async function terms(scope: CompanyScope, input: ShiftInput, base?: ShiftRow): Promise<Terms> {
  const siteId = input.siteId === undefined && base ? base.site_id : idOrNull(input.siteId);
  if (!siteId) throw new InputError("Choose the site.", "siteId");
  if (!base || siteId !== base.site_id) {
    const site = await scope.selectFrom("sites").select("id").where("id", "=", siteId).where("archived_at", "is", null).executeTakeFirst();
    if (!site) throw new InputError("That site isn't in the list any more. Choose again.", "siteId");
  }
  const positionId = input.positionId === undefined && base ? base.position_id : idOrNull(input.positionId);
  if (positionId && (!base || positionId !== base.position_id)) {
    const position = await scope
      .selectFrom("positions")
      .select("id")
      .where("id", "=", positionId)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!position) throw new InputError("That position isn't in the list any more. Choose again.", "positionId");
  }
  const staffId = input.staffId === undefined && base ? base.staff_id : idOrNull(input.staffId);
  if (staffId && (!base || staffId !== base.staff_id)) {
    const person = await scope
      .selectFrom("staff")
      .select("id")
      .where("id", "=", staffId)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!person) throw new InputError("That person isn't in the list any more. Choose again.", "staffId");
  }
  const day = input.day === undefined && base ? base.day : dayOf(input.day, "day");
  const start = input.start === undefined && base ? base.start_min : parseTime(input.start, "start");
  // The end is a time of day; at or before the start it is on the next day.
  let end: number;
  if (input.end === undefined && base) end = input.start === undefined ? base.end_min : start + (base.end_min - base.start_min);
  else {
    end = parseTime(input.end, "end");
    if (end <= start) end += 1440;
  }
  if (end - start > MAX_SHIFT_MINUTES) throw new InputError("A shift can be 16 hours at most. Check the start and end.", "end");
  let breakMin = base?.break_min ?? 0;
  if (input.breakMinutes !== undefined) {
    const raw = input.breakMinutes == null || input.breakMinutes === "" ? 0 : input.breakMinutes;
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0)
      throw new InputError("Give the break in whole minutes.", "breakMinutes");
    breakMin = raw;
  }
  if (breakMin >= end - start) throw new InputError("The break has to be shorter than the shift.", "breakMinutes");
  let note = base?.note ?? null;
  if (input.note !== undefined) {
    note = String(input.note ?? "").trim() || null;
    if (note && note.length > 500) throw new InputError("Keep the note under 500 characters.", "note");
  }
  const flag = (raw: unknown, was: number | undefined, field: string, fallback: number) => {
    if (raw === undefined) return was ?? fallback;
    if (raw === true || raw === 1) return 1;
    if (raw === false || raw === 0) return 0;
    throw new InputError("Choose yes or no.", field);
  };
  return {
    site_id: siteId,
    position_id: positionId,
    staff_id: staffId,
    day,
    start_min: start,
    end_min: end,
    break_min: breakMin,
    note,
    hide_end: flag(input.hideEnd, base?.hide_end, "hideEnd", 0),
    available: flag(input.available, base?.available, "available", 1),
  };
}

interface Slot {
  id?: string;
  staff_id: string | null;
  day: string;
  start_min: number;
  end_min: number;
}
/**
 * One person can't be in two places: the shifts being written are checked against that person's other shifts
 * around those days, at whichever site, and against each other. Shifts taken off the roster don't count.
 */
async function refuseOverlap(scope: CompanyScope, wanted: Slot[]) {
  const mine = wanted.filter((w) => w.staff_id);
  if (mine.length === 0) return;
  const days = mine.map((w) => w.day).sort();
  const origin = addDays(days[0]!, -1);
  const ids = new Set(mine.map((w) => w.id).filter(Boolean));
  const others = (
    (await scope
      .selectFrom("shifts")
      .select(["id", "staff_id", "day", "start_min", "end_min", "removed"])
      .where("staff_id", "in", [...new Set(mine.map((w) => w.staff_id!))])
      .where("day", ">=", origin)
      .where("day", "<=", addDays(days.at(-1)!, 1))
      .execute()) as (Slot & { id: string; removed: number })[]
  ).filter((o) => !o.removed && !ids.has(o.id));
  const span = (s: Slot) => {
    const base = daysBetween(origin, s.day) * 1440;
    return [base + s.start_min, base + s.end_min] as const;
  };
  const taken: Slot[] = [...others, ...mine];
  for (const w of mine) {
    const [a, b] = span(w);
    const hit = taken.find((o) => o !== w && o.staff_id === w.staff_id && span(o)[0] < b && a < span(o)[1]);
    if (!hit) continue;
    const person = await scope.selectFrom("staff").select("display_name").where("id", "=", w.staff_id!).executeTakeFirst();
    throw new InputError(
      `${person?.display_name ?? "This person"} already works on ${hit.day} from ${formatTime(hit.start_min)} to ${formatTime(hit.end_min)}. Move one of the two shifts or give this one to someone else.`,
      "staffId",
      {
        key: "{{v1}} already works on {{day}} from {{v2}} to {{v3}}. Move one of the two shifts or give this one to someone else.",
        values: { v1: person?.display_name ?? "This person", day: hit.day, v2: formatTime(hit.start_min), v3: formatTime(hit.end_min) },
      },
    );
  }
}

/** Approved time off can't be planned: the person is not there. */
async function refuseTimeOff(scope: CompanyScope, wanted: Slot[]) {
  const mine = wanted.filter((w) => w.staff_id);
  if (mine.length === 0) return;
  const days = mine.map((w) => w.day).sort();
  const off = await scope
    .selectFrom("time_off")
    .select(["staff_id", "from_day", "to_day"])
    .where("status", "=", "approved")
    .where("staff_id", "in", [...new Set(mine.map((w) => w.staff_id!))])
    .where("to_day", ">=", days[0]!)
    .where("from_day", "<=", days.at(-1)!)
    .execute();
  for (const w of mine) {
    const hit = off.find((o) => o.staff_id === w.staff_id && o.from_day <= w.day && w.day <= o.to_day);
    if (!hit) continue;
    const person = await scope.selectFrom("staff").select("display_name").where("id", "=", w.staff_id!).executeTakeFirst();
    throw new InputError(
      `${person?.display_name ?? "This person"} has approved time off from ${hit.from_day} to ${hit.to_day}. Choose someone else or another day.`,
      "staffId",
      {
        key: "{{v1}} has approved time off from {{from_day}} to {{to_day}}. Choose someone else or another day.",
        values: { v1: person?.display_name ?? "This person", from_day: hit.from_day, to_day: hit.to_day },
      },
    );
  }
}
/** What stops a person from being planned: another shift at that time, or approved time off. */
export async function refuseBusy(scope: CompanyScope, wanted: Slot[]) {
  await refuseOverlap(scope, wanted);
  await refuseTimeOff(scope, wanted);
}

const label = (t: { day: string; start_min: number; end_min: number }) =>
  `Shift on ${t.day}, ${formatTime(t.start_min)} to ${formatTime(t.end_min)}`;

/** Adds a shift; with `repeat`, one for each day it repeats on. Returns the first. */
export async function addShift(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: ShiftInput,
  now = Date.now(),
): Promise<{ shift: ShiftView; made: number; ids: string[] }> {
  const t = await terms(scope, input);
  let series: Repeat | null = null;
  if (input.repeat) series = repeatOf(input.repeat, t.day);
  const days = series ? occurrences(series) : [t.day];
  if (days.length === 0) throw new InputError("That repeats on no day at all. Check the last day.", "repeat.until");
  const rows = days.map((day) => ({ ...t, day, id: crypto.randomUUID() }));
  await refuseBusy(scope, rows);
  let seriesId: string | null = null;
  if (series && rows.length > 1) {
    seriesId = crypto.randomUUID();
    await createRow(
      scope,
      ctx,
      "shift_series",
      {
        id: seriesId,
        every: series.every,
        interval: series.interval,
        starts_on: series.startsOn,
        ends_on: series.endsOn,
        count: series.count,
        created_at: now,
      },
      `Repeating shift from ${series.startsOn}`,
    );
  }
  for (const r of rows)
    await createRow(scope, ctx, "shifts", { ...r, series_id: seriesId, told: null, removed: 0, override: null, created_at: now }, label(r));
  return { shift: await getShift(scope, rows[0]!.id), made: rows.length, ids: rows.map((r) => r.id) };
}

/** The people a form names: `staffIds`, or the one `staffId`; none is an open shift. */
function peopleOf(input: ShiftInput): (string | null)[] {
  if (input.staffIds === undefined || input.staffIds === null) return [idOrNull(input.staffId)];
  if (!Array.isArray(input.staffIds) || input.staffIds.some((p) => typeof p !== "string"))
    throw new InputError("Choose the people from the list.", "staffIds");
  const people = [...new Set(input.staffIds as string[])];
  return people.length > 0 ? people : [null];
}

/**
 * What the new shift form sends: one shift for each person chosen (none: one open shift) and, when the repeat
 * names weekdays, one repeat for each of those weekdays, starting on the first such weekday from the first day.
 * All of it is refused or none of it is written (the caller runs it in one transaction).
 */
export async function addShifts(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: ShiftInput,
  now = Date.now(),
): Promise<{ shifts: ShiftView[]; made: number; ids: string[] }> {
  const people = peopleOf(input);
  const weekdays = input.repeat ? weekdaysOf(input.repeat.weekdays) : [];
  if (weekdays.length > 0 && input.repeat?.every !== "week")
    throw new InputError("Weekdays can only be chosen when the shift repeats every week.", "repeat.weekdays");
  const first = dayOf(input.day, "day");
  const starts = weekdays.length === 0 ? [first] : weekdays.map((w) => addDays(first, (w - weekdayOf(first) + 7) % 7));
  const shifts: ShiftView[] = [];
  const ids: string[] = [];
  let made = 0;
  for (const person of people)
    for (const day of starts.sort()) {
      const one = await addShift(scope, ctx, { ...input, staffId: person, staffIds: undefined, day, repeat: input.repeat }, now);
      shifts.push(one.shift);
      ids.push(...one.ids);
      made += one.made;
    }
  return { shifts, made, ids };
}

/** The shifts a change is for: this one, this and the later ones of its repeat, or all of its repeat. */
async function targets(scope: CompanyScope, row: ShiftRow, which: Scope): Promise<ShiftRow[]> {
  if (which === "one" || !row.series_id) return [row];
  const all = ((await scope.selectFrom("shifts").select(COLUMNS).where("series_id", "=", row.series_id).execute()) as ShiftRow[])
    .filter((r) => !r.removed)
    .sort(byTime);
  return which === "all" ? all : all.filter((r) => r.day >= row.day);
}

/**
 * Changes a shift. For a repeating shift `which` says how far the change goes: the others move by the same
 * number of days and take the same times, person, position, break and note.
 */
export async function updateShift(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: ShiftInput,
  which: Scope = "one",
): Promise<{ shift: ShiftView; changed: number }> {
  const row = await rowOf(scope, id);
  if (row.removed) throw new InputError("That shift was taken off the roster. Put it back first.", "id");
  const t = await terms(scope, input, row);
  const shift = daysBetween(row.day, t.day);
  const rows = await targets(scope, row, which);
  const next = rows.map((r) => ({ ...t, id: r.id, day: r.id === row.id ? t.day : addDays(r.day, shift) }));
  await refuseBusy(scope, next);
  let changed = 0;
  for (const n of next) {
    const { id: rowId, ...patch } = n;
    // One shift changed on its own no longer follows its repeat.
    const done = await updateRow(
      scope,
      ctx,
      "shifts",
      rowId,
      which === "one" && row.series_id ? { ...patch, series_id: null } : patch,
      label(n),
    );
    if (done) changed++;
  }
  return { shift: await getShift(scope, id), changed };
}

/**
 * Takes a shift off the roster. One that staff were never told about is deleted; one they know is marked
 * and stays until the next publish, which is when they are told.
 */
export async function removeShift(scope: CompanyScope, ctx: ChangeContext, id: string, which: Scope = "one"): Promise<{ removed: number }> {
  const row = await rowOf(scope, id);
  let removed = 0;
  for (const r of await targets(scope, row, which)) {
    if (r.removed) continue;
    if (r.told) await updateRow(scope, ctx, "shifts", r.id, { removed: 1 }, label(r));
    else await deleteRow(scope, ctx, "shifts", r.id, label(r));
    removed++;
  }
  return { removed };
}

/** Puts back a shift that was taken off but not yet published as gone. */
export async function restoreShift(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<ShiftView> {
  const row = await rowOf(scope, id);
  if (!row.removed) return viewOf(row);
  await refuseBusy(scope, [row]);
  await updateRow(scope, ctx, "shifts", id, { removed: 0 }, label(row));
  return getShift(scope, id);
}

/** A shift without its week: `offset` days from the week's first day. */
export interface Placed {
  offset: number;
  position_id: string | null;
  staff_id: string | null;
  start_min: number;
  end_min: number;
  break_min: number;
  note: string | null;
  hide_end?: number;
  available?: number;
}
/**
 * Lays shifts over the week that starts on `to`, as new shifts nobody was told about. The week must be empty
 * at that site. A person who already works then, or who left, makes an open shift, so nothing is lost and
 * nobody is double-booked; a position that is gone is left out of the shift.
 */
export async function placeWeek(
  scope: CompanyScope,
  ctx: ChangeContext,
  siteId: string,
  to: string,
  items: Placed[],
  now = Date.now(),
  /** How many days it is laid over: 1 for a day, 7 for a week, the days of a month. */
  span = 7,
  what: "day" | "week" | "month" = "week",
): Promise<{ copied: number; open: number }> {
  const site = await scope.selectFrom("sites").select("id").where("id", "=", siteId).where("archived_at", "is", null).executeTakeFirst();
  if (!site) throw new InputError("That site isn't in the list any more. Choose again.", "siteId");
  const there = (await shiftRows(scope, { from: to, to: addDays(to, span - 1), siteId })).filter((r) => !r.removed);
  if (there.length > 0)
    throw new InputError(`That ${what} already has shifts at this site. Choose an empty ${what}.`, "to", {
      key: "That {{what}} already has shifts at this site. Choose an empty {{what}}.",
      values: { what },
    });
  const active = async (table: "staff" | "positions") =>
    new Set((await scope.selectFrom(table).select("id").where("archived_at", "is", null).execute()).map((r) => r.id));
  const people = await active("staff");
  const positions = await active("positions");
  let open = 0;
  let copied = 0;
  for (const item of [...items].sort((a, b) => a.offset - b.offset || a.start_min - b.start_min)) {
    const { offset, ...rest } = item;
    const row = { ...rest, site_id: siteId, id: crypto.randomUUID(), day: addDays(to, offset) };
    if (row.position_id && !positions.has(row.position_id)) row.position_id = null;
    if (row.staff_id) {
      let free = people.has(row.staff_id);
      if (free)
        try {
          await refuseBusy(scope, [row]);
        } catch (e) {
          if (!(e instanceof InputError)) throw e;
          free = false;
        }
      if (!free) {
        row.staff_id = null;
        open++;
      }
    }
    await createRow(
      scope,
      ctx,
      "shifts",
      {
        ...row,
        hide_end: row.hide_end ?? 0,
        available: row.available ?? 1,
        series_id: null,
        told: null,
        removed: 0,
        override: null,
        created_at: now,
      },
      label(row),
    );
    copied++;
  }
  return { copied, open };
}

/** Copies a week of one site's roster to another week (see `placeWeek`). */
export async function copyWeek(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId?: unknown; from?: unknown; to?: unknown },
  now = Date.now(),
): Promise<{ copied: number; open: number }> {
  const siteId = idOrNull(input.siteId);
  if (!siteId) throw new InputError("Choose the site.", "siteId");
  const from = dayOf(input.from, "from");
  const to = dayOf(input.to, "to");
  if (from === to) throw new InputError("Choose another week to copy to.", "to");
  return placeWeek(scope, ctx, siteId, to, await weekOf(scope, siteId, from), now);
}
/** The shifts of a site's week from `from`, as they can be laid over another week. */
export const weekOf = (scope: CompanyScope, siteId: string, from: string): Promise<Placed[]> => spanOf(scope, siteId, from, 7);
/** The shifts of a site from `from` for `days` days, each as an offset from `from`. */
export async function spanOf(scope: CompanyScope, siteId: string, from: string, days: number): Promise<Placed[]> {
  return (await shiftRows(scope, { from, to: addDays(from, days - 1), siteId }))
    .filter((r) => !r.removed)
    .map((r) => ({
      offset: daysBetween(from, r.day),
      position_id: r.position_id,
      staff_id: r.staff_id,
      start_min: r.start_min,
      end_min: r.end_min,
      break_min: r.break_min,
      note: r.note,
      hide_end: r.hide_end,
      available: r.available,
    }));
}
