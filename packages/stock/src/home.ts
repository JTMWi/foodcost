import type { CompanyScope } from "@foodcost/db";
import { orderHistory } from "./order-history.ts";
import { listOrders, orderSuggestions } from "./orders.ts";

/*
 * The kitchen's part of Home (plan "Home tab dashboard", phase 4): what is running low, what is on its way, and how many dishes were
 * written down as sold today. Names and counts only, never a price or a total (ADR 0013, ADR 0032). Each part is asked for by what the
 * person may do, so a part not asked for is null.
 */
export interface KitchenHome {
  /** Items below their minimum (production plans left out), with the first few names. */
  low: { count: number; names: string[] } | null;
  /** Purchase orders sent and not yet received, and drafts not yet sent. */
  orders: { waiting: number; drafts: number } | null;
  /** Dishes written down as sold since `hours` ago; null when nothing was, so an unused tile stays hidden (decision D3). */
  sold: { entries: number; dishes: number } | null;
}

const NAMES = 5;

export async function kitchenHome(
  scope: CompanyScope,
  opts: { stock: boolean; orders: boolean; sold: boolean; hours: number; now?: number },
): Promise<KitchenHome> {
  let low: KitchenHome["low"] = null;
  let orders: KitchenHome["orders"] = null;
  if (opts.stock) {
    const lines = (await orderSuggestions(scope, { now: opts.now }))
      .flatMap((s) => s.lines)
      .filter((l) => l.kind !== "production" && l.lowQty > 0);
    low = { count: lines.length, names: lines.slice(0, NAMES).map((l) => l.name) };
  }
  if (opts.orders) {
    const list = await listOrders(scope, { now: opts.now });
    orders = { waiting: list.filter((o) => o.status === "ordered").length, drafts: list.filter((o) => o.status === "draft").length };
  }
  let sold: KitchenHome["sold"] = null;
  if (opts.sold) {
    const list = await orderHistory(scope, { hours: opts.hours, now: opts.now, limit: 500 });
    if (list.length > 0) sold = { entries: list.length, dishes: list.reduce((n, e) => n + e.qty - e.sentBackQty, 0) };
  }
  return { low, orders, sold };
}
