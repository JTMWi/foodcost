import type { ContractKind, Person } from "./api.ts";
import { addDays, addMonths, firstOfMonth, firstOfQuarter, lastOfMonth, mondayOf } from "./days.ts";

/* What the roster screens share: the shape of a shift, the filters and what is waiting to be published. */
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
  hideEnd?: boolean;
  /** Staff may ask for it while nobody has it. */
  available?: boolean;
}
export interface Shift extends Told {
  id: string;
  start: string;
  end: string;
  minutes: number;
  seriesId: string | null;
  /** never: not published yet; same: staff know it as it is; changed: differs from what they were told. */
  state: "never" | "same" | "changed" | "removed";
  told: Told | null;
}
export interface WeekHours {
  staffId: string;
  minutes: number;
  shifts: number;
  contractMinutes: number | null;
  overMinutes: number | null;
}
export type View = "day" | "week" | "month" | "quarter";
export const VIEWS: View[] = ["day", "week", "month", "quarter"];
export interface Holiday {
  day: string;
  name: string;
}
/** A day with fewer people planned in a position than the site needs. */
export interface Short {
  day: string;
  positionId: string;
  needed: number;
  planned: number;
}
export interface Template {
  id: string;
  siteId: string;
  name: string;
  kind: "day" | "week" | "month";
  shifts: number;
}

/** The days a view is about: the day, its week from Monday, its month or its quarter. */
export function spanOf(view: View, day: string): { from: string; to: string } {
  if (view === "day") return { from: day, to: day };
  if (view === "week") return { from: mondayOf(day), to: addDays(mondayOf(day), 6) };
  if (view === "month") return { from: firstOfMonth(day), to: lastOfMonth(day) };
  const from = firstOfQuarter(day);
  return { from, to: lastOfMonth(addMonths(from, 2)) };
}
/** The days a view shows: a month and a quarter are filled out to whole weeks. */
export function gridOf(view: View, day: string): { from: string; to: string } {
  const span = spanOf(view, day);
  return view === "month" || view === "quarter" ? { from: mondayOf(span.from), to: addDays(mondayOf(span.to), 6) } : span;
}
/** Where "earlier" (-1) and "later" (1) lead. */
export function stepOf(view: View, day: string, dir: 1 | -1): string {
  if (view === "day") return addDays(day, dir);
  if (view === "week") return addDays(mondayOf(day), 7 * dir);
  return addMonths(spanOf(view, day).from, (view === "month" ? 1 : 3) * dir);
}
/** The day another view opens on: today when the days shown hold it, else their first day. */
export function anchorOf(view: View, day: string, now: string): string {
  const span = spanOf(view, day);
  return now >= span.from && now <= span.to ? now : span.from;
}
/** What a day or a week holds, for the month and quarter views. Shifts taken off don't count as work. */
export function sumOf(shifts: Shift[]): { shifts: number; open: number; minutes: number; pending: number } {
  const sum = { shifts: 0, open: 0, minutes: 0, pending: 0 };
  for (const s of shifts) {
    if (s.state !== "same") sum.pending++;
    if (s.state === "removed") continue;
    sum.shifts++;
    if (s.staffId === null) sum.open++;
    sum.minutes += s.minutes;
  }
  return sum;
}

/** "" means all. `who` is a person's id, "open" for shifts nobody has yet, or "team" for the people under the signed-in person. */
export interface Filters {
  positionId: string;
  who: string;
  kind: "" | ContractKind;
  repeat: "" | "once" | "repeat";
}
export const NO_FILTERS: Filters = { positionId: "", who: "", kind: "", repeat: "" };
export const filtering = (f: Filters) => f.positionId !== "" || f.who !== "" || f.kind !== "" || f.repeat !== "";

/** Every filter that is set must fit. The contract type is the person's; an open shift has none. */
export function applyFilters(
  shifts: Shift[],
  f: Filters,
  people: Pick<Person, "id" | "contract">[],
  team: ReadonlySet<string> = new Set(),
): Shift[] {
  const kindOf = new Map(people.map((p) => [p.id, p.contract?.kind ?? null]));
  return shifts.filter(
    (s) =>
      (f.positionId === "" || s.positionId === f.positionId) &&
      (f.who === "" ||
        (f.who === "open" ? s.staffId === null : f.who === "team" ? s.staffId !== null && team.has(s.staffId) : s.staffId === f.who)) &&
      (f.kind === "" || (s.staffId !== null && kindOf.get(s.staffId) === f.kind)) &&
      (f.repeat === "" || (f.repeat === "repeat") === (s.seriesId !== null)),
  );
}

/** What a publish would tell staff. */
export function pendingOf(shifts: Shift[]): { new: number; changed: number; removed: number; total: number } {
  const count = { new: 0, changed: 0, removed: 0, total: 0 };
  for (const s of shifts) {
    if (s.state === "same") continue;
    count[s.state === "never" ? "new" : s.state]++;
    count.total++;
  }
  return count;
}

/* The filters and the site are remembered on this device, so the roster opens the way it was left. */
const FILTERS = "shifts.roster.filters";
const SITE = "shifts.roster.site";
function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage switched off: nothing is remembered.
    return null;
  }
}
function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The same.
  }
}
export function loadFilters(): Filters {
  try {
    const kept = JSON.parse(read(FILTERS) ?? "{}") as Partial<Record<keyof Filters, unknown>>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const repeat = text(kept.repeat);
    return {
      positionId: text(kept.positionId),
      who: text(kept.who),
      kind: (["fixed", "student", "flexi", "extra"].includes(text(kept.kind)) ? text(kept.kind) : "") as Filters["kind"],
      repeat: repeat === "once" || repeat === "repeat" ? repeat : "",
    };
  } catch {
    return NO_FILTERS;
  }
}
export const saveFilters = (f: Filters) => write(FILTERS, JSON.stringify(f));
export const loadSite = (): string => read(SITE) ?? "";
export const saveSite = (id: string) => write(SITE, id);
