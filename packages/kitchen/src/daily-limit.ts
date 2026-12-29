import { businessDate, InputError, type CompanyScope } from "@foodcost/db";

/** The most a dish can be limited to in a day. */
export const DAILY_LIMIT_MAX = 100_000;

/** A typed limit: a whole number of 1 or more, or null for none. */
export function cleanDailyLimit(value: unknown): number | null {
  if (value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > DAILY_LIMIT_MAX)
    throw new InputError(`The daily limit is a whole number from 1 to ${DAILY_LIMIT_MAX}, or empty for no limit.`, "dailyLimit");
  return n;
}

/**
 * How many of each dish were sold in the business day that `now` falls in, minus what guests sent back. With a site, only that site's day;
 * without one, every site's own day added together (so a business with two sites reaches a limit sooner, never later).
 * Training sales do not count. Nothing is stored: the day's events are the count.
 */
export async function soldToday(scope: CompanyScope, opts: { siteId?: string | null; now?: number } = {}): Promise<Map<string, number>> {
  const now = opts.now ?? Date.now();
  let q = scope.selectFrom("sites").select(["id", "time_zone", "business_day_starts_minute"]).where("archived_at", "is", null);
  if (opts.siteId) q = q.where("id", "=", opts.siteId);
  const sold = new Map<string, number>();
  for (const site of await q.execute()) {
    const day = businessDate(now, site.time_zone, site.business_day_starts_minute);
    const rows = await scope
      .selectFrom("events")
      .select(["type", "payload"])
      .where("site_id", "=", site.id)
      .where("business_date", "=", day)
      .where("training", "=", 0)
      .where("type", "in", ["sale.recorded", "stock.wasted"])
      .execute();
    for (const r of rows) {
      const p = JSON.parse(r.payload) as { menuItemId?: string; qty?: number; sentBackOf?: string };
      if (!p.menuItemId) continue;
      if (r.type === "stock.wasted" && !p.sentBackOf) continue;
      const qty = Number(p.qty ?? 0);
      if (!Number.isFinite(qty)) continue;
      sold.set(p.menuItemId, (sold.get(p.menuItemId) ?? 0) + (r.type === "sale.recorded" ? qty : -qty));
    }
  }
  return sold;
}

/** The dishes whose daily limit is reached right now (a dish with no limit is never in it). */
export async function limitReached(scope: CompanyScope, opts: { siteId?: string | null; now?: number } = {}): Promise<Set<string>> {
  const limited = await scope
    .selectFrom("menu_items")
    .select(["id", "daily_limit"])
    .where("daily_limit", "is not", null)
    .where("archived_at", "is", null)
    .execute();
  if (!limited.length) return new Set();
  const sold = await soldToday(scope, opts);
  return new Set(limited.filter((m) => (sold.get(m.id) ?? 0) >= m.daily_limit!).map((m) => m.id));
}
