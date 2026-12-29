import { businessDate, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";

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

/** The site a count is for: the one asked for, else the oldest live one (a business with one site never has to say). */
async function siteOf(scope: CompanyScope, siteId?: string | null) {
  let q = scope.selectFrom("sites").select(["id", "time_zone", "business_day_starts_minute"]).where("archived_at", "is", null);
  if (siteId) q = q.where("id", "=", siteId);
  return q.orderBy("created_at").executeTakeFirst();
}

/**
 * How many of each dish are used up at one site in the business day that `now` falls in: sold, minus what guests sent back, plus what
 * someone typed in to correct the count (`menu.sold_adjusted`), plus what is on orders that are not made yet (those are not sold
 * events until the kitchen is done, so nothing is counted twice). Training sales do not count; an order wanted on another day does
 * not count today. Nothing is stored: the day's events and open lines are the count.
 */
export async function soldToday(scope: CompanyScope, opts: { siteId?: string | null; now?: number } = {}): Promise<Map<string, number>> {
  const now = opts.now ?? Date.now();
  const sold = new Map<string, number>();
  const site = await siteOf(scope, opts.siteId);
  if (!site) return sold;
  const add = (id: string, qty: number) => {
    if (Number.isFinite(qty)) sold.set(id, (sold.get(id) ?? 0) + qty);
  };
  const day = businessDate(now, site.time_zone, site.business_day_starts_minute);
  const rows = await scope
    .selectFrom("events")
    .select(["type", "payload"])
    .where("site_id", "=", site.id)
    .where("business_date", "=", day)
    .where("training", "=", 0)
    .where("type", "in", ["sale.recorded", "stock.wasted", ADJUSTED])
    .execute();
  for (const r of rows) {
    const p = JSON.parse(r.payload) as { menuItemId?: string; qty?: number; delta?: number; sentBackOf?: string };
    if (!p.menuItemId) continue;
    if (r.type === ADJUSTED) add(p.menuItemId, Number(p.delta ?? 0));
    else if (r.type === "sale.recorded") add(p.menuItemId, Number(p.qty ?? 0));
    else if (p.sentBackOf) add(p.menuItemId, -Number(p.qty ?? 0));
  }
  const open = await scope
    .selectFrom("kitchen_order_lines")
    .innerJoin("kitchen_orders", "kitchen_orders.id", "kitchen_order_lines.order_id")
    .select(["kitchen_order_lines.menu_item_id", "kitchen_order_lines.qty", "kitchen_orders.ready_at"])
    .where("kitchen_orders.site_id", "=", site.id)
    .where("kitchen_orders.closed_at", "is", null)
    .where("kitchen_order_lines.done_at", "is", null)
    .where("kitchen_order_lines.removed_at", "is", null)
    .where("kitchen_order_lines.out_at", "is", null)
    .execute();
  for (const l of open) {
    if (!l.menu_item_id) continue;
    if (l.ready_at != null && businessDate(l.ready_at, site.time_zone, site.business_day_starts_minute) !== day) continue;
    add(l.menu_item_id, l.qty);
  }
  return sold;
}

/** The dishes whose daily limit is reached right now at the site (a dish with no limit is never in it). */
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

/** The event that corrects a day's count (a sale rung up somewhere else, a dish spoiled): a signed amount, never edited. */
export const ADJUSTED = "menu.sold_adjusted";

/**
 * Sets today's count of a dish at a site to `to`: writes the difference as one event. The count includes what is on open orders, so
 * the figure typed is the figure shown. Returns the count afterwards.
 */
export async function setSoldToday(
  scope: CompanyScope,
  input: { menuItemId: string; to: unknown; siteId?: string | null; userId: string | null; now?: number },
): Promise<number> {
  const to = Number(input.to);
  if (!Number.isInteger(to) || to < 0 || to > DAILY_LIMIT_MAX) throw new InputError("Sold today is a whole number, 0 or more.", "sold");
  const dish = await scope
    .selectFrom("menu_items")
    .select("id")
    .where("id", "=", input.menuItemId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!dish) throw new InputError("That dish isn't on the menu any more.", "menuItemId");
  const site = await siteOf(scope, input.siteId);
  if (!site) throw new InputError("Add a site first.", "siteId");
  const now = input.now ?? Date.now();
  const current = (await soldToday(scope, { siteId: site.id, now })).get(dish.id) ?? 0;
  const delta = to - current;
  if (delta !== 0)
    await scope
      .insertInto("events", {
        id: crypto.randomUUID(),
        site_id: site.id,
        device_id: null,
        device_seq: null,
        user_id: input.userId,
        type: ADJUSTED,
        business_date: businessDate(now, site.time_zone, site.business_day_starts_minute),
        training: 0,
        payload: JSON.stringify({ menuItemId: dish.id, delta }),
        at: now,
        recorded_at: now,
      })
      .execute();
  return to;
}

/** Changes only a dish's daily limit (null = none), in one undoable save. False when the dish is not there. */
export async function setDailyLimit(scope: CompanyScope, ctx: ChangeContext, id: string, limit: unknown): Promise<boolean> {
  const next = cleanDailyLimit(limit);
  const m = await scope
    .selectFrom("menu_items")
    .select(["name", "daily_limit"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!m) return false;
  if (m.daily_limit === next) return true;
  await updateRow(scope, ctx, "menu_items", id, { daily_limit: next, updated_at: ctx.now ?? Date.now() }, `Menu item ${m.name}`);
  return true;
}
