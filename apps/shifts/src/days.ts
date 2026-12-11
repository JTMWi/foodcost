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
  new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(ms(day));
/** "4 Jan 2027". */
export const dateName = (day: string): string =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(ms(day));
/** Minutes as whole hours and the minutes left. */
export const hoursOf = (minutes: number): { hours: number; minutes: number } => ({
  hours: Math.trunc(Math.abs(minutes) / 60),
  minutes: Math.abs(minutes) % 60,
});
