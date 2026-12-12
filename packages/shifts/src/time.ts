import { InputError } from "@foodcost/db";

/*
 * Days and times on a roster. A day is an ISO date in the site's own calendar; a time is minutes from that
 * day's midnight. No time zone is involved until a clock time has to be compared with one (Phase 4).
 */
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDay(text: unknown): text is string {
  if (typeof text !== "string") return false;
  const m = DAY.exec(text);
  if (!m) return false;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === text;
}
/** A real calendar day, or an InputError that names the field. */
export function dayOf(raw: unknown, field: string): string {
  if (!isDay(raw)) throw new InputError("Use a date like 2027-01-31.", field);
  return raw;
}
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number): string => new Date(ms(day) + n * 86_400_000).toISOString().slice(0, 10);
/** Whole days from `from` to `to`; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string): number => Math.round((ms(to) - ms(from)) / 86_400_000);
/** 0 Monday … 6 Sunday. */
export const weekdayOf = (day: string): number => (new Date(ms(day)).getUTCDay() + 6) % 7;
/** The Monday of the week a day is in. */
export const mondayOf = (day: string): string => addDays(day, -weekdayOf(day));

/** "18:30" or "9:05" as minutes from midnight; "24:00" is not a time of day. */
export function parseTime(raw: unknown, field: string): number {
  const m = typeof raw === "string" ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim()) : null;
  if (!m) throw new InputError("Give the time as hours and minutes, such as 18:30.", field);
  return Number(m[1]) * 60 + Number(m[2]);
}
/** Minutes from midnight as "18:30"; past midnight it wraps, so 1500 is "01:00". */
export function formatTime(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
