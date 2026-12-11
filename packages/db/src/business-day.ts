/**
 * The business day a moment belongs to at a site. A bar open until 03:00
 * books those sales on the previous day, like tills do (GKS "bookingDate").
 */
export function businessDate(at: number, timeZone: string, dayStartsMinute: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const minuteOfDay = get("hour") * 60 + get("minute");
  const local = Date.UTC(get("year"), get("month") - 1, get("day"));
  const day = minuteOfDay < dayStartsMinute ? local - 86_400_000 : local;
  return new Date(day).toISOString().slice(0, 10);
}

/** True for an IANA time zone name this server knows, such as "Europe/Brussels". */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
