import type { ContractKind, Person } from "./api.ts";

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
export type View = "week" | "day";

/** "" means all. `who` is a person's id, or "open" for shifts nobody has yet. */
export interface Filters {
  positionId: string;
  who: string;
  kind: "" | ContractKind;
  repeat: "" | "once" | "repeat";
}
export const NO_FILTERS: Filters = { positionId: "", who: "", kind: "", repeat: "" };
export const filtering = (f: Filters) => f.positionId !== "" || f.who !== "" || f.kind !== "" || f.repeat !== "";

/** Every filter that is set must fit. The contract type is the person's; an open shift has none. */
export function applyFilters(shifts: Shift[], f: Filters, people: Pick<Person, "id" | "contract">[]): Shift[] {
  const kindOf = new Map(people.map((p) => [p.id, p.contract?.kind ?? null]));
  return shifts.filter(
    (s) =>
      (f.positionId === "" || s.positionId === f.positionId) &&
      (f.who === "" || (f.who === "open" ? s.staffId === null : s.staffId === f.who)) &&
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
