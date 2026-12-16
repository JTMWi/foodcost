import { dateLocale } from "@foodcost/ui";
/* Days on the roster: ISO dates, counted without any time zone. */
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const isDay = (text: string | undefined): text is string => !!text && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(ms(text));
export const addDays = (day: string, n: number): string => new Date(ms(day) + n * 86_400_000).toISOString().slice(0, 10);
/** The Monday of the week a day is in. */
export const mondayOf = (day: string): string => addDays(day, -((new Date(ms(day)).getUTCDay() + 6) % 7));
/** Today on this device's own calendar. */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
/** "Mon 4 Jan", as this device writes dates. */
export const dayName = (day: string): string =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(ms(day));
/** "4 Jan 2027". */
export const dateName = (day: string): string =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(ms(day));
/** Minutes as whole hours and the minutes left. */
export const hoursOf = (minutes: number): { hours: number; minutes: number } => ({
  hours: Math.trunc(Math.abs(minutes) / 60),
  minutes: Math.abs(minutes) % 60,
});

/** The first and the last day of the month a day is in. */
export const firstOfMonth = (day: string): string => `${day.slice(0, 8)}01`;
export function addMonths(day: string, n: number): string {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
export const lastOfMonth = (day: string): string => addDays(addMonths(day, 1), -1);
/** The first day of the quarter a day is in: 1 January, April, July or October. */
export function firstOfQuarter(day: string): string {
  const month = Number(day.slice(5, 7));
  return `${day.slice(0, 5)}${String(month - ((month - 1) % 3)).padStart(2, "0")}-01`;
}
/** "January 2027". */
export const monthName = (day: string): string =>
  new Intl.DateTimeFormat(dateLocale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(ms(day));
/** "4 Jan". */
export const shortDate = (day: string): string =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", timeZone: "UTC" }).format(ms(day));
/** "Monday" for 0 … "Sunday" for 6; `short` gives "Mon". 4 January 2027 is a Monday. */
export const weekdayName = (weekday: number, short = false): string =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: short ? "short" : "long", timeZone: "UTC" }).format(ms(addDays("2027-01-04", weekday)));
/** The same day a year later (29 February becomes 1 March). */
export function yearAfter(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y + 1, m - 1, d)).toISOString().slice(0, 10);
}
