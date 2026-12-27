import { MINUTE_MS } from "./availability.ts";
import type { Rate } from "./assets.ts";

/*
 * Price by period (ADR 0044, phase 2). Pure: a rate card and a length of time in, the cheapest price in cents out. The card has up
 * to four prices (hour, day, weekend, week) and each has a shortest rental (`minPeriods`). A started period is charged whole:
 * 25 hours is two days at the day rate, or a day and an hour, whichever is less. The weekend rate holds for a rental of at most
 * three days that takes in a Saturday and a Sunday (the caller says so: it knows the place's clock). Nothing here rounds money
 * or adds a fee or VAT; those are the booking's and the invoice's.
 */
const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
export const WEEKEND_MAX_MINUTES = 3 * DAY;

/** The price of one unit of the item for `minutes`, or null when the rate card cannot price it (no rates). */
export function priceForPeriod(rates: readonly Rate[], minutes: number, opts: { coversWeekend?: boolean } = {}): number | null {
  if (!(minutes > 0)) return null;
  const by = new Map(rates.map((r) => [r.per, r]));
  const hour = by.get("hour");
  const day = by.get("day");
  const week = by.get("week");
  const weekend = by.get("weekend");
  const charged = (r: Rate | undefined, n: number) => (r && n > 0 ? Math.max(n, r.minPeriods) * r.priceCents : 0);

  // What is left after whole weeks: days and hours, each only when the card has the rate.
  const rest = (r: number): number | null => {
    if (r <= 0) return 0;
    let best: number | null = null;
    const maxDays = day ? Math.ceil(r / DAY) : 0;
    for (let d = 0; d <= maxDays; d++) {
      const left = Math.max(0, r - d * DAY);
      if (left > 0 && !hour) continue;
      const cost = charged(day, d) + charged(hour, Math.ceil(left / HOUR));
      if (best === null || cost < best) best = cost;
    }
    return best;
  };

  let best: number | null = null;
  const take = (c: number | null) => {
    if (c !== null && (best === null || c < best)) best = c;
  };
  if (weekend && opts.coversWeekend && minutes <= WEEKEND_MAX_MINUTES) take(weekend.priceCents);
  const maxWeeks = week ? Math.ceil(minutes / WEEK) : 0;
  for (let w = 0; w <= maxWeeks; w++) {
    const r = rest(Math.max(0, minutes - w * WEEK));
    if (r !== null) take(charged(week, w) + r);
  }
  return best;
}

const WEEKDAYS = new Map([
  ["Sat", 6],
  ["Sun", 0],
]);

/** True when the period takes in both a Saturday and a Sunday on the wall clock of `timeZone`. */
export function coversWeekend(from: number, to: number, timeZone: string): boolean {
  if (to - from > WEEKEND_MAX_MINUTES * MINUTE_MS) return false;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone });
  } catch {
    fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
  }
  const seen = new Set<number>();
  for (let t = from; t < to; t += 3 * 60 * MINUTE_MS) {
    const d = WEEKDAYS.get(fmt.format(new Date(t)));
    if (d !== undefined) seen.add(d);
  }
  const last = WEEKDAYS.get(fmt.format(new Date(to - 1)));
  if (last !== undefined) seen.add(last);
  return seen.size === 2;
}
