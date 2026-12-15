import type { CompanyScope } from "@foodcost/db";
import { convertQty } from "@foodcost/costing";
import { conditionsOf, nextOrderDeadline, type NextDeadline, type VendorConditions } from "@foodcost/kitchen";

/** An ingredient is offered as "keeps long" from this many days of shelf life. */
export const KEEPS_FROM_DAYS = 30;
const TOP_UPS_MAX = 8;

/** Something of the same supplier that could be added to a draft to reach an amount; one pack of it. */
export interface TopUp {
  ingredientId: string;
  name: string;
  packQty: number;
  packUnit: string;
  packPriceCents: number;
  /** "low": counted here and under what the site orders up to. "keeps": someone said it keeps at least a month. */
  reason: "low" | "keeps";
  shelfLifeDays: number | null;
}

/**
 * What the supplier's delivery conditions say about a draft order (supplier statistics, phase 3). Advice only: nothing here
 * blocks an order or changes one. Amounts are the saved order's, with the orders of other sites that go out with it.
 */
export interface OrderAdvice {
  /** This order and the ones that go out with it, lines without a price left out. */
  totalCents: number;
  conditions: VendorConditions;
  /** How much the order is under the supplier's minimum; null when it is not, or when no minimum is known. */
  underMinimumCents: number | null;
  /** How much more makes delivery free; null when it already is, or when no such amount is known. */
  toFreeDeliveryCents: number | null;
  /** Only while the order is under one of the two amounts: low stock first, then what keeps longest. */
  topUps: TopUp[];
  /** The last moment to send this order for the supplier's next delivery; null when the supplier has no deadline in numbers. */
  deadline: NextDeadline | null;
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

export async function orderAdvice(
  scope: CompanyScope,
  order: { id: string; siteId: string; vendorId: string; totalCents: number; ingredientIds: string[] },
  now = Date.now(),
): Promise<OrderAdvice | null> {
  const vendor = await scope.selectFrom("vendors").selectAll().where("id", "=", order.vendorId).executeTakeFirst();
  if (!vendor) return null;
  const conditions = conditionsOf(vendor);
  const short = (limit: number | null) => (limit != null && order.totalCents < limit ? limit - order.totalCents : null);
  const underMinimumCents = short(conditions.minOrderCents);
  const toFreeDeliveryCents = short(conditions.freeDeliveryCents);
  const site = await scope.selectFrom("sites").select("time_zone").where("id", "=", order.siteId).executeTakeFirst();
  const deadline = nextOrderDeadline(conditions, now, site?.time_zone ?? "Europe/Brussels");
  const advice: OrderAdvice = { totalCents: order.totalCents, conditions, underMinimumCents, toFreeDeliveryCents, topUps: [], deadline };
  if (underMinimumCents == null && toFreeDeliveryCents == null) return advice;

  const taken = new Set(order.ingredientIds);
  const candidates = (
    await scope
      .selectFrom("ingredients")
      .select(["id", "name", "name_key", "pack_qty", "pack_unit", "pack_price_cents", "shelf_life_days"])
      .where("vendor_id", "=", order.vendorId)
      .where("archived_at", "is", null)
      .where("kind", "!=", "prep")
      .orderBy("name_key")
      .execute()
  ).filter((i) => !taken.has(i.id) && i.pack_qty && i.pack_unit && i.pack_price_cents);
  if (!candidates.length) return advice;
  const ids = candidates.map((i) => i.id);
  const items = await scope
    .selectFrom("stock_items")
    .select(["id", "ingredient_id", "unit", "min_qty", "par_qty"])
    .where("site_id", "=", order.siteId)
    .where("archived_at", "is", null)
    .where("ingredient_id", "in", ids)
    .execute();
  const levels = items.length
    ? await scope
        .selectFrom("stock_levels")
        .innerJoin("stock_locations", "stock_locations.id", "stock_levels.location_id")
        .select(["stock_levels.stock_item_id", "stock_levels.qty"])
        .where(
          "stock_levels.stock_item_id",
          "in",
          items.map((i) => i.id),
        )
        .where("stock_locations.archived_at", "is", null)
        .execute()
    : [];
  // What is already on its way counts as there: an item that was just ordered is not "running low".
  const coming = await scope
    .selectFrom("purchase_order_lines")
    .innerJoin("purchase_orders", "purchase_orders.id", "purchase_order_lines.order_id")
    .select([
      "purchase_order_lines.ingredient_id",
      "purchase_order_lines.packs",
      "purchase_order_lines.received_packs",
      "purchase_order_lines.pack_qty",
      "purchase_order_lines.pack_unit",
    ])
    .where("purchase_orders.site_id", "=", order.siteId)
    .where("purchase_orders.status", "=", "ordered")
    .where("purchase_order_lines.ingredient_id", "in", ids)
    .execute();

  const low: (TopUp & { filled: number })[] = [];
  const keeps: TopUp[] = [];
  for (const i of candidates) {
    const top = {
      ingredientId: i.id,
      name: i.name,
      packQty: i.pack_qty!,
      packUnit: i.pack_unit!,
      packPriceCents: i.pack_price_cents!,
      shelfLifeDays: i.shelf_life_days,
    };
    const item = items.find((x) => x.ingredient_id === i.id);
    const target = item ? (item.par_qty ?? item.min_qty) : null;
    if (item && target != null && target > 0) {
      const have = r4(
        levels.filter((l) => l.stock_item_id === item.id).reduce((t, l) => t + l.qty, 0) +
          coming
            .filter((c) => c.ingredient_id === i.id)
            .reduce((t, c) => t + (convertQty(Math.max(0, c.packs - c.received_packs) * c.pack_qty, c.pack_unit, item.unit) ?? 0), 0),
      );
      if (have < target) {
        low.push({ ...top, reason: "low", filled: have / target });
        continue;
      }
    }
    if (i.shelf_life_days != null && i.shelf_life_days >= KEEPS_FROM_DAYS) keeps.push({ ...top, reason: "keeps" });
  }
  low.sort((x, y) => x.filled - y.filled);
  keeps.sort((x, y) => y.shelfLifeDays! - x.shelfLifeDays!);
  advice.topUps = [...low.map(({ filled: _filled, ...t }) => t), ...keeps].slice(0, TOP_UPS_MAX);
  return advice;
}
