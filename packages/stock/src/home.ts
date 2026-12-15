import type { CompanyScope } from "@foodcost/db";
import { conditionsOf, nextOrderDeadline, supplierPriceChanges } from "@foodcost/kitchen";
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
  /**
   * Suppliers with at least one product that got dearer in the last 30 days (supplier statistics, phase 5), with the first few names;
   * null when none did or the person may not read the report. A count and names, never a price or a percentage.
   */
  suppliers: { raised: number; names: string[] } | null;
  /**
   * Reminders to order: suppliers whose deadline (in numbers) falls within a day, and for whom a draft order waits or something
   * runs low. Soonest first; null when there is none or the person may not see the stock.
   */
  orderBy: OrderReminder[] | null;
}
export interface OrderReminder {
  vendorId: string;
  name: string;
  at: number;
  /** "14:00" on the business's clock; null = until the day ends. */
  time: string | null;
  today: boolean;
  deliveryDay: string;
  /** A draft order for this supplier is waiting to be sent; otherwise something of theirs runs low. */
  draft: boolean;
}
/** A deadline is reminded of from this long before it. */
export const REMIND_WITHIN_MS = 24 * 3_600_000;

const NAMES = 5;
const RAISED_DAYS = 30;

/** The suppliers among `wants` (supplier id to whether a draft waits) whose next deadline falls within a day, soonest first. */
async function remindersFor(scope: CompanyScope, wants: Map<string, boolean>, now: number): Promise<OrderReminder[]> {
  const site = await scope.selectFrom("sites").select("time_zone").orderBy("created_at").orderBy("id").executeTakeFirst();
  const vendors = await scope
    .selectFrom("vendors")
    .selectAll()
    .where("id", "in", [...wants.keys()])
    .where("archived_at", "is", null)
    .execute();
  const list = vendors.flatMap((v): OrderReminder[] => {
    const d = nextOrderDeadline(conditionsOf(v), now, site?.time_zone ?? "Europe/Brussels");
    if (!d || d.at - now > REMIND_WITHIN_MS) return [];
    return [{ vendorId: v.id, name: v.name, at: d.at, time: d.time, today: d.today, deliveryDay: d.deliveryDay, draft: wants.get(v.id)! }];
  });
  list.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  return list;
}

/**
 * Every supplier an order has to go out to within a day: a draft order waits for them, or something of theirs runs low. The
 * same list Home shows, whole and for nobody in particular: the notification about it goes to whoever sets orders up.
 */
export async function orderReminders(scope: CompanyScope, now = Date.now()): Promise<OrderReminder[]> {
  const wants = new Map<string, boolean>();
  for (const s of await orderSuggestions(scope, { now })) if (s.vendorId && s.lines.length) wants.set(s.vendorId, false);
  for (const o of await listOrders(scope, { now })) if (o.status === "draft" && o.vendorId) wants.set(o.vendorId, true);
  return wants.size ? remindersFor(scope, wants, now) : [];
}

export async function kitchenHome(
  scope: CompanyScope,
  opts: { stock: boolean; orders: boolean; sold: boolean; suppliers?: boolean; hours: number; now?: number },
): Promise<KitchenHome> {
  let low: KitchenHome["low"] = null;
  let orders: KitchenHome["orders"] = null;
  const wants = new Map<string, boolean>();
  if (opts.stock) {
    const suggestions = await orderSuggestions(scope, { now: opts.now });
    for (const s of suggestions) if (s.vendorId && s.lines.length) wants.set(s.vendorId, false);
    const lines = suggestions.flatMap((s) => s.lines).filter((l) => l.kind !== "production" && l.lowQty > 0);
    low = { count: lines.length, names: lines.slice(0, NAMES).map((l) => l.name) };
  }
  if (opts.orders) {
    const list = await listOrders(scope, { now: opts.now });
    orders = { waiting: list.filter((o) => o.status === "ordered").length, drafts: list.filter((o) => o.status === "draft").length };
    for (const o of list) if (o.status === "draft" && o.vendorId) wants.set(o.vendorId, true);
  }
  let orderBy: KitchenHome["orderBy"] = null;
  if (wants.size > 0) {
    const list = await remindersFor(scope, wants, opts.now ?? Date.now());
    if (list.length) orderBy = list.slice(0, NAMES);
  }
  let sold: KitchenHome["sold"] = null;
  if (opts.sold) {
    const list = await orderHistory(scope, { hours: opts.hours, now: opts.now, limit: 500 });
    if (list.length > 0) sold = { entries: list.length, dishes: list.reduce((n, e) => n + e.qty - e.sentBackQty, 0) };
  }
  let suppliers: KitchenHome["suppliers"] = null;
  if (opts.suppliers) {
    const to = opts.now ?? Date.now();
    const report = await supplierPriceChanges(scope, { from: to - RAISED_DAYS * 86_400_000, to });
    const raised = report.suppliers.filter((s) => s.vendorId !== null && s.name !== "" && s.up > 0);
    raised.sort((a, b) => b.up - a.up || a.name.localeCompare(b.name));
    if (raised.length > 0) suppliers = { raised: raised.length, names: raised.slice(0, NAMES).map((s) => s.name) };
  }
  return { low, orders, sold, suppliers, orderBy };
}
