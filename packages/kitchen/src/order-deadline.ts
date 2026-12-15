import { WEEKDAYS, type VendorConditions } from "./catalog.ts";

/*
 * The next moment an order must be in at a supplier, worked out from its delivery days, how many days before delivery it wants
 * the order and until what time. Pure: the caller gives the moment and the time zone of the business. A supplier that only has
 * a deadline in words has none here.
 */
export interface NextDeadline {
  /** The last moment to order. */
  at: number;
  /** The day that moment falls on, on the business's clock, and the time on it ("14:00"); null means until the day ends. */
  orderDay: string;
  time: string | null;
  /** The delivery this order is for. */
  deliveryDay: string;
  /** Whether `orderDay` is today on the business's clock. */
  today: boolean;
}

const DAY = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (day: string) => WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;

/** The wall clock at `at` in `timeZone`, written as if it were UTC. */
function wall(at: number, timeZone: string): number {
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
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
}
/** The moment the wall clock in `timeZone` shows `minute` minutes past midnight on `day`. */
export function localMoment(day: string, minute: number, timeZone: string): number {
  const want = Date.parse(`${day}T00:00:00Z`) + minute * 60_000;
  // Two steps: the second one puts right a first guess that fell on the other side of a clock change.
  let at = want - (wall(want, timeZone) - want);
  at = want - (wall(at, timeZone) - at);
  return at;
}
export const localDay = (at: number, timeZone: string) => new Date(wall(at, timeZone)).toISOString().slice(0, 10);

export function nextOrderDeadline(
  c: Pick<VendorConditions, "deliveryDays" | "orderDaysBefore" | "orderByTime">,
  now: number,
  timeZone: string,
): NextDeadline | null {
  if (c.orderDaysBefore == null && c.orderByTime == null) return null;
  const before = c.orderDaysBefore ?? 0;
  const m = c.orderByTime ? /^(\d{1,2}):(\d{2})$/.exec(c.orderByTime) : null;
  const minute = m ? Number(m[1]) * 60 + Number(m[2]) : null;
  const today = localDay(now, timeZone);
  // Far enough to pass a week without delivery days plus the longest "days before".
  for (let d = 0; d <= 7 + before; d++) {
    const deliveryDay = addDays(today, d);
    if (c.deliveryDays.length && !c.deliveryDays.includes(weekdayOf(deliveryDay))) continue;
    const orderDay = addDays(deliveryDay, -before);
    const at = minute == null ? localMoment(addDays(orderDay, 1), 0, timeZone) : localMoment(orderDay, minute, timeZone);
    if (at > now)
      return { at, orderDay, time: minute == null ? null : c.orderByTime!.padStart(5, "0"), deliveryDay, today: orderDay === today };
  }
  return null;
}
