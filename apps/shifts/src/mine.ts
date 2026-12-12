import { addDays } from "./days.ts";
import type { Told } from "./roster.ts";

/* What the screens for staff themselves and the planners' answers share: shapes, and a few rules about days. */
export type ToldShift = Told & { id: string };
export interface MyRequest {
  id: string;
  shiftId: string;
  status: "asked" | "accepted" | "refused";
}
export interface Change {
  shiftId: string;
  kind: "new" | "changed" | "removed";
  before: Told | null;
  after: Told | null;
}
export interface PublishNotice {
  eventId: string;
  at: number;
  siteId: string;
  from: string;
  to: string;
  changes: Change[];
  seenAt: number | null;
}
export interface MyRoster {
  /** Null when this login isn't linked to anyone in the staff list. */
  me: { id: string; name: string } | null;
  shifts: ToldShift[];
  colleagues: ToldShift[];
  open: ToldShift[];
  requests: MyRequest[];
  notices: PublishNotice[];
  names: { staff: Record<string, string>; positions: Record<string, string>; sites: Record<string, string> };
}
export interface Availability {
  id: string;
  staffId: string;
  kind: "unavailable" | "available";
  day: string | null;
  weekday: number | null;
  startsOn: string | null;
  endsOn: string | null;
  start: string | null;
  end: string | null;
  startMin: number | null;
  endMin: number | null;
  note: string | null;
}
export interface TimeOff {
  id: string;
  staffId: string;
  from: string;
  to: string;
  note: string | null;
  status: "asked" | "approved" | "refused";
  answer: string | null;
}
/** What someone said about one day. */
export interface DayMark {
  staffId: string;
  day: string;
  kind: "unavailable" | "available";
  startMin: number | null;
  endMin: number | null;
  note: string | null;
}
export interface ShiftRequest {
  id: string;
  shiftId: string;
  staffId: string;
  status: "asked" | "accepted" | "refused";
}

/** 1380 as "23:00"; minutes past midnight are on the next day, so 1500 is "01:00". */
export function clock(min: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(min / 60) % 24)}:${two(min % 60)}`;
}
export const timesOf = (s: { startMin: number; endMin: number }): string => `${clock(s.startMin)}–${clock(s.endMin)}`;

/**
 * What one change of a publish means for a person: they got a shift, their shift changed, or a shift they
 * had is no longer theirs (taken off, or given to someone else).
 */
export function tellOf(change: Change, me: string): { kind: "new" | "changed" | "gone"; shift: Told; was: Told | null } | null {
  const { before, after } = change;
  if (after?.staffId === me)
    return before?.staffId === me ? { kind: "changed", shift: after, was: before } : { kind: "new", shift: after, was: null };
  return before?.staffId === me ? { kind: "gone", shift: before, was: null } : null;
}

const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
/** Whether an entry is about a day: that day itself, or its weekday between the entry's first and last day. */
export function appliesOn(a: Pick<Availability, "day" | "weekday" | "startsOn" | "endsOn">, day: string): boolean {
  if (a.day !== null) return a.day === day;
  return a.weekday === weekdayOf(day) && (a.startsOn === null || day >= a.startsOn) && (a.endsOn === null || day <= a.endsOn);
}
/** Whether a "can't work" is in the way of work at these minutes: all day, or times that overlap. */
export function inTheWay(
  a: { kind: string; startMin: number | null; endMin: number | null },
  shift: { startMin: number; endMin: number },
): boolean {
  if (a.kind !== "unavailable") return false;
  if (a.startMin === null || a.endMin === null) return true;
  return a.startMin < shift.endMin && shift.startMin < a.endMin;
}
/** "09:30" as minutes; null for anything else. */
export function minutesOf(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
/** The entries that say a person can't work a shift typed as a day and two times. An end before the start is the next day. */
export function inTheWayOf(entries: Availability[], day: string, start: string, end: string): Availability[] {
  const from = minutesOf(start);
  let to = minutesOf(end);
  if (from === null || to === null) return [];
  if (to <= from) to += 1440;
  return entries.filter((a) => appliesOn(a, day) && inTheWay(a, { startMin: from, endMin: to! }));
}
/** How far ahead a person's own screen looks: six weeks from today. */
export const lookAhead = (today: string) => ({ from: today, to: addDays(today, 41) });
