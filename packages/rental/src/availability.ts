/*
 * The availability engine of rental (ADR 0044, phase 1). Pure: no database, no clock. A claim takes `qty` units of one item from
 * `from` up to but not including `to` (epoch milliseconds). After a claim ends the item is kept back for the item's buffer
 * (cleaning, a return check), so a claim occupies `from` up to `to + buffer`. A period asked for is held to the same rule on its
 * own end, so a rental that would leave no time for the next one is counted as clashing with it.
 * Everything that claims an item (a block now, a booking in phase 2) is turned into a `Claim` in one place, `claimsOf` in
 * `check.ts`, and the engine knows nothing else about them.
 */
export interface Claim {
  from: number;
  to: number;
  qty: number;
}

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

/** The most units of an item in use at one moment between `from` and `to` (plus the buffer after `to`). */
export function peakUse(claims: readonly Claim[], bufferMs: number, from: number, to: number): number {
  const end = to + bufferMs;
  const events: [number, number][] = [];
  for (const c of claims) {
    const start = Math.max(c.from, from);
    const stop = Math.min(c.to + bufferMs, end);
    if (stop <= start) continue;
    events.push([start, c.qty], [stop, -c.qty]);
  }
  // At the same moment one claim ending is counted before another starting: back to back is not a clash.
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0;
  let peak = 0;
  for (const [, delta] of events) {
    now += delta;
    if (now > peak) peak = now;
  }
  return peak;
}

/** How many of `total` units are free for the whole of the period; never below zero. */
export function freeUnits(total: number, claims: readonly Claim[], bufferMs: number, from: number, to: number): number {
  return Math.max(0, total - peakUse(claims, bufferMs, from, to));
}

/** Free units on each of the given days, each a half-open window `[from, to)`. */
export function freePerDay(
  total: number,
  claims: readonly Claim[],
  bufferMs: number,
  days: readonly { day: string; from: number; to: number }[],
): { day: string; free: number }[] {
  return days.map((d) => ({ day: d.day, free: freeUnits(total, claims, bufferMs, d.from, d.to) }));
}

/** The time of midnight at the start of `day` (YYYY-MM-DD) on the wall clock of an IANA time zone. */
export function dayStart(day: string, timeZone: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const zone = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(zone.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(t / 1000) * 1000;
  };
  // Two passes settle the offset at the very moment of midnight, also on the day the clocks change.
  let start = guess - offsetAt(guess);
  start = guess - offsetAt(start);
  return start;
}

/** The day after `day` (YYYY-MM-DD), as plain calendar arithmetic. */
export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
