import { addDays, daysBetween } from "./time.ts";

/*
 * What a moment is on a site's own wall clock (Phase 4). The roster counts days and minutes in the site's own
 * time, so a clock-in, which is a moment in epoch milliseconds, is turned into a day and a minute of that day
 * before it is compared with a shift.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}
export interface Local {
  /** ISO date on the site's calendar. */
  day: string;
  /** Minutes from that day's midnight. */
  minute: number;
}
export function localOf(at: number, timeZone: string): Local {
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(at))) parts[p.type] = p.value;
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}
/** A wall-clock time as minutes counted from `origin`'s midnight, so two of them compare across midnight. */
export const absMinute = (origin: string, day: string, minute: number): number => daysBetween(origin, day) * 1440 + minute;
/**
 * The business day a moment belongs to: before the site's business day starts (default 05:00) it is still the
 * day before, so a clock-in at 01:30 after a night shift belongs to the evening it began.
 */
export function businessDayOf(at: number, timeZone: string, startsMinute: number): string {
  const l = localOf(at, timeZone);
  return l.minute < startsMinute ? addDays(l.day, -1) : l.day;
}
/**
 * The moment a wall-clock time is, on a site's calendar: the other way round from `localOf`. Only the times that
 * happen exactly once are exact; the hour skipped when clocks go forward and the hour that happens twice when they
 * go back give an answer within an hour (a manager typing a correction will not notice, and the day is right).
 */
export function momentOf(day: string, minute: number, timeZone: string): number {
  const wall = Date.parse(`${day}T00:00:00Z`) + minute * 60_000;
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const l = localOf(guess, timeZone);
    const shown = Date.parse(`${l.day}T00:00:00Z`) + l.minute * 60_000;
    const off = wall - shown;
    if (off === 0) return guess;
    guess += off;
  }
  return guess;
}
