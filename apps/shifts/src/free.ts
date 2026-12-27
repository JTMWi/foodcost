import type { DayMark, TimeOff } from "./mine.ts";
import { addDays } from "./days.ts";
import type { Shift } from "./roster.ts";

/*
 * Who is free on which day, worked out on the screen from what the roster already answers: the days off,
 * what people said about a day and the shifts they have. Nothing here is a rule: it only says what a planner
 * would see by reading every day of the roster, person by person.
 */
export type FreeStatus =
  /** Approved time off. */
  | "off"
  /** Said they can't work, all day. */
  | "cant"
  /** Said they can't work between two times. */
  | "part"
  /** Already has a shift. */
  | "shift"
  /** Asked for time off, not answered yet. */
  | "asked"
  /** Said they would like to work. */
  | "wants"
  /** Nothing said, nothing planned. */
  | "free";
export interface FreeCell {
  status: FreeStatus;
  /** The times of a partial "can't work", and of the shifts, as "09:00–12:00". */
  times: string[];
}
export interface FreeData {
  marks: DayMark[];
  timeOff: TimeOff[];
  shifts: Shift[];
}

/** The longest range the screen asks for in one go: the roster answers at most a year, and a table of that is no use. */
export const MAX_FREE_DAYS = 62;

export const daysIn = (from: string, to: string): string[] => {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < MAX_FREE_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
};

const clock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const span = (a: number, b: number) => `${clock(a)}–${clock(b)}`;

/**
 * One person on one day. The first that fits wins: approved time off, then "can't work" (all day, then part of the day),
 * then a shift already planned, then time off that was asked for, then "would like to work", else free.
 * A shift taken off the roster does not count.
 */
export function cellOf(staffId: string, day: string, data: FreeData): FreeCell {
  if (data.timeOff.some((r) => r.staffId === staffId && r.status === "approved" && r.from <= day && day <= r.to))
    return { status: "off", times: [] };
  const marks = data.marks.filter((m) => m.staffId === staffId && m.day === day);
  const cant = marks.filter((m) => m.kind === "unavailable");
  if (cant.some((m) => m.startMin === null || m.endMin === null)) return { status: "cant", times: [] };
  if (cant.length > 0) return { status: "part", times: cant.map((m) => span(m.startMin!, m.endMin!)) };
  const shifts = data.shifts.filter((s) => s.staffId === staffId && s.day === day && s.state !== "removed");
  if (shifts.length > 0) return { status: "shift", times: shifts.map((s) => span(s.startMin, s.endMin)) };
  if (data.timeOff.some((r) => r.staffId === staffId && r.status === "asked" && r.from <= day && day <= r.to))
    return { status: "asked", times: [] };
  if (marks.some((m) => m.kind === "available")) return { status: "wants", times: [] };
  return { status: "free", times: [] };
}

/** A person is free for the whole range when no day says they are away or busy: asked time off and a part-day "can't" still count as not free. */
export const isFree = (s: FreeStatus) => s === "free" || s === "wants";

export interface FreeRow {
  staffId: string;
  cells: FreeCell[];
  /** On how many of the days the person is free. */
  free: number;
}
export function freeGrid(staffIds: string[], days: string[], data: FreeData): FreeRow[] {
  return staffIds.map((staffId) => {
    const cells = days.map((d) => cellOf(staffId, d, data));
    return { staffId, cells, free: cells.filter((c) => isFree(c.status)).length };
  });
}
