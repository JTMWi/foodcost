import type { MenuProduct, SalesChannel, TimedPrice } from "./menu-version.ts";

/** The weekday (1 Monday to 7 Sunday) and the minute of the day on the wall clock of a time zone, at a moment. */
export function localMoment(at: number, timeZone: string): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { weekday, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/**
 * The timed price that holds for a product in a channel at a moment, or null when the usual price does. A till and Foodcost use this one
 * rule, so a price shown, charged and read back is always the same. No two timed prices of one channel hold together (the version
 * is checked for that), so there is at most one.
 */
export function timedPriceAt(
  product: Pick<MenuProduct, "timedPrices" | "openPrice">,
  channel: SalesChannel,
  at: number,
  timeZone: string,
): TimedPrice | null {
  if (product.openPrice || !product.timedPrices?.length) return null;
  const { weekday, minute } = localMoment(at, timeZone);
  return (
    product.timedPrices.find(
      (x) => x.channel === channel && x.days.includes(weekday) && minute >= x.fromMinute && minute < x.untilMinute,
    ) ?? null
  );
}
