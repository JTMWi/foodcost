import { orderAdvice, type OrderAdvice } from "./order-advice.ts";
import { createHash } from "node:crypto";
import type { CompanyScope, PurchaseOrderStatus } from "@foodcost/db";
import { convertQty, isUnit } from "@foodcost/costing";
import { getLookAheadDays, InputError, type Report } from "@foodcost/kitchen";
import { choosePacks, type PackOption } from "./packs.ts";
import { siteOf, type StockGroup } from "./stock.ts";
import { plansChangedAfter } from "./plan-notes.ts";
import { addDays, planUses, siteToday, useInUnit, type PlanView } from "./production.ts";
import { recordUsage } from "./usage.ts";

/**
 * Ordering (ADR 0009, Phase 3): what to order per supplier, in the supplier's
 * pack, and orders from draft to received.
 *
 * An item is suggested when what is there plus what is already on order is
 * below its minimum (or below "order up to" when it has no minimum); enough
 * is suggested to reach "order up to" (or the minimum), rounded up to whole
 * packs. Receiving an order puts the packs into stock through recordUsage.
 *
 * Open production plans (ADR 0031) are demand: what the plans due within the look-ahead take of an ingredient comes off what is there
 * before it is compared with the minimum. A line says why it is there: `low_stock`, `production` or `both`, and which plans.
 *
 * An ingredient sold in several pack sizes (ADR 0030) gets the packs that cover the need with the least over, then the fewest packs,
 * then the lowest price: see `choosePacks`. `picks` lists them; the older single-pack fields describe the first pick.
 *
 * An order goes out by hand (shared, printed or downloaded) or by email to the supplier's order address
 * (`vendors.order_email`, queued by the route `POST /stock/orders/:id/email` and marked here): `markOrdered`
 * records how in `sent_via`. Another sender is a new value in ORDER_SENDERS.
 */

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ORDER_SENDERS = ["manual", "email"] as const;
export type OrderSender = (typeof ORDER_SENDERS)[number];

export interface SuggestedLine {
  ingredientId: string;
  itemId: string;
  name: string;
  sku: string | null;
  /** The stock item's unit, and what is there, on order, the minimum and "order up to", in it. */
  unit: string;
  total: number;
  onOrder: number;
  minQty: number | null;
  parQty: number | null;
  /** How much is needed to reach the target, in the stock unit. */
  need: number;
  /** What to order: whole packs of packQty packUnit ("loose" when there is no pack: then packQty is 1). The first pick. */
  packs: number;
  packQty: number;
  packUnit: string;
  packLabel: string;
  /** Only with prices. */
  packPriceCents?: number | null;
  /** All the packs to order, largest first; one when the ingredient has one pack size. */
  picks: SuggestedPick[];
  /** What the picks hold beyond the need, in the stock unit. */
  over: number;
  /** Why the line is here: the stock is low, open production plans need it, or both. */
  kind: SuggestionKind;
  /** The part of `need` that is for low stock and the part that is for production plans, in the stock unit (they add up to `need`). */
  lowQty: number;
  productionQty: number;
  /** The plans that take it, soonest first. */
  plans: SuggestedPlan[];
  /** The day the first plan needs it (null for a low stock line), and the day to order by when the supplier's lead time is known. */
  neededBy: string | null;
  orderBy: string | null;
  /** True when the day to order by has passed (order now: it will come after the plan day). */
  late: boolean;
}
export type SuggestionKind = "low_stock" | "production" | "both";
export interface SuggestedPlan {
  id: string;
  recipeId: string;
  recipeName: string;
  day: string;
  servings: number;
  /** What this plan takes of the ingredient, in the stock unit. */
  qty: number;
  overdue: boolean;
}
export interface SuggestedPick {
  packs: number;
  packQty: number;
  packUnit: string;
  packLabel: string;
  /** Only with prices. */
  packPriceCents?: number | null;
}
export interface Suggestion {
  vendorId: string | null;
  vendorName: string;
  /** Days the supplier needs from order to delivery, when it said. */
  leadTimeDays: number | null;
  lines: SuggestedLine[];
  totalCents?: number;
}

/** `loose`: no pack is known, so an amount is ordered as it is; every other pack is bought whole. */
export type Pack = { packQty: number; packUnit: string; label: string; priceCents: number | null; inStock: number; loose: boolean };

/** The supplier's pack (from the price list) when it converts to the stock unit; else the counting pack; else loose. */
export function packFor(
  ing: { pack_qty: number | null; pack_unit: string | null; pack_price_cents: number | null },
  item: { unit: string; pack_name: string | null; pack_size: number | null },
): Pack {
  if (ing.pack_qty && ing.pack_unit) {
    const inStock = convertQty(ing.pack_qty, ing.pack_unit, item.unit);
    if (inStock && inStock > 0)
      return {
        packQty: ing.pack_qty,
        packUnit: ing.pack_unit,
        label: `${r4(ing.pack_qty)} ${ing.pack_unit}`,
        priceCents: ing.pack_price_cents,
        inStock,
        loose: false,
      };
  }
  if (item.pack_size)
    return {
      packQty: item.pack_size,
      packUnit: item.unit,
      label: `${item.pack_name ?? "pack"} of ${r4(item.pack_size)} ${item.unit}`,
      priceCents: null,
      inStock: item.pack_size,
      loose: false,
    };
  return { packQty: 1, packUnit: item.unit, label: item.unit, priceCents: null, inStock: 1, loose: true };
}

function planOf(p: PlanView, qty: number): SuggestedPlan {
  return { id: p.id, recipeId: p.recipeId, recipeName: p.recipeName, day: p.day, servings: p.servings, qty, overdue: p.overdue };
}

/** Every pack the ingredient is bought in that converts to the stock unit: its own pack and the other sizes saved for it. */
export function packOptions(
  ing: { pack_qty: number | null; pack_unit: string | null; pack_price_cents: number | null },
  extras: { id: string; qty: number; unit: string; price_cents: number | null }[],
  unit: string,
): (PackOption & Pack)[] {
  const out: (PackOption & Pack)[] = [];
  const add = (key: string, qty: number, packUnit: string, priceCents: number | null) => {
    const inStock = convertQty(qty, packUnit, unit);
    if (inStock && inStock > 0)
      out.push({ key, size: inStock, priceCents, packQty: qty, packUnit, label: `${r4(qty)} ${packUnit}`, inStock, loose: false });
  };
  if (ing.pack_qty && ing.pack_unit) add("main", ing.pack_qty, ing.pack_unit, ing.pack_price_cents);
  for (const e of extras) add(e.id, e.qty, e.unit, e.price_cents);
  return out;
}

/** Amounts still to come in on orders sent and not closed, per ingredient, in `unit`. */
export async function onOrder(scope: CompanyScope, siteId: string): Promise<{ ingredientId: string; qty: number; unit: string }[]> {
  const rows = await scope
    .selectFrom("purchase_order_lines")
    .innerJoin("purchase_orders", "purchase_orders.id", "purchase_order_lines.order_id")
    .select([
      "purchase_order_lines.ingredient_id",
      "purchase_order_lines.packs",
      "purchase_order_lines.received_packs",
      "purchase_order_lines.pack_qty",
      "purchase_order_lines.pack_unit",
    ])
    .where("purchase_orders.site_id", "=", siteId)
    .where("purchase_orders.status", "=", "ordered")
    .execute();
  return rows.map((r) => ({ ingredientId: r.ingredient_id, qty: Math.max(0, r.packs - r.received_packs) * r.pack_qty, unit: r.pack_unit }));
}

/** What to order now, grouped by supplier (items without one last). */
export async function orderSuggestions(
  scope: CompanyScope,
  opts: { siteId?: string | null; withPrices?: boolean; group?: StockGroup | null; lookAheadDays?: number; now?: number } = {},
): Promise<Suggestion[]> {
  const site = await siteOf(scope, opts.siteId);
  const production = await planUses(scope, site.id, {
    lookAheadDays: opts.lookAheadDays ?? (await getLookAheadDays(scope)),
    now: opts.now,
  });
  const today = siteToday(site, opts.now);
  const items = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .leftJoin("vendors", "vendors.id", "ingredients.vendor_id")
    .select([
      "stock_items.id",
      "stock_items.ingredient_id",
      "stock_items.unit",
      "stock_items.min_qty",
      "stock_items.par_qty",
      "stock_items.pack_name",
      "stock_items.pack_size",
      "ingredients.name",
      "ingredients.name_key",
      "ingredients.sku",
      "ingredients.pack_qty",
      "ingredients.pack_unit",
      "ingredients.pack_price_cents",
      "ingredients.vendor_id",
      "vendors.name as vendor_name",
      "vendors.lead_time_days as lead_time_days",
    ])
    .where("stock_items.site_id", "=", site.id)
    .where("stock_items.archived_at", "is", null)
    // What the kitchen makes itself is made, not ordered.
    .where("ingredients.kind", "!=", "prep")
    .$if(opts.group === "food", (q) => q.where("ingredients.kind", "!=", "supply"))
    .$if(opts.group === "nonfood", (q) => q.where("ingredients.kind", "=", "supply"))
    .orderBy("ingredients.name_key")
    .execute();
  const ids = items.map((i) => i.id);
  const levels = ids.length
    ? await scope
        .selectFrom("stock_levels")
        .innerJoin("stock_locations", "stock_locations.id", "stock_levels.location_id")
        .select(["stock_levels.stock_item_id", "stock_levels.qty"])
        .where("stock_levels.stock_item_id", "in", ids)
        .where("stock_locations.archived_at", "is", null)
        .execute()
    : [];
  const coming = await onOrder(scope, site.id);
  const extraPacks = items.length
    ? await scope
        .selectFrom("ingredient_packs")
        .select(["id", "ingredient_id", "qty", "unit", "price_cents"])
        .where(
          "ingredient_id",
          "in",
          items.map((i) => i.ingredient_id),
        )
        .execute()
    : [];
  const groups = new Map<string, Suggestion>();
  for (const i of items) {
    const point = i.min_qty ?? i.par_qty;
    const target = i.par_qty ?? i.min_qty;
    const total = r4(levels.filter((l) => l.stock_item_id === i.id).reduce((t, l) => t + l.qty, 0));
    const ordered = r4(
      coming.filter((c) => c.ingredientId === i.ingredient_id).reduce((t, c) => t + (convertQty(c.qty, c.unit, i.unit) ?? 0), 0),
    );
    // What the open plans take of it, per plan, in the stock unit. A plan whose unit cannot be turned into it is left out.
    const taken: SuggestedPlan[] = [];
    for (const u of production.uses.filter((x) => x.ingredientId === i.ingredient_id)) {
      const qty = useInUnit(u, i.unit, production.nutrition(i.ingredient_id));
      if (qty != null && qty > 0) taken.push(planOf(u.plan, r4(qty)));
    }
    const demand = r4(taken.reduce((t, p) => t + p.qty, 0));
    // With neither a minimum nor "order up to" an item is only ordered for plans, and only what they lack.
    if (point == null && target == null && demand <= 0) continue;
    const have = r4(total + ordered);
    const projected = r4(have - demand);
    const low = point != null && have < point;
    if (projected >= (point ?? 0)) continue;
    const need = r4((target ?? 0) - projected);
    if (need <= 0) continue;
    const lowQty = low ? r4(Math.min(need, (target ?? 0) - have)) : 0;
    const productionQty = r4(need - lowQty);
    const kind: SuggestionKind = lowQty > 0 && productionQty > 0 ? "both" : lowQty > 0 ? "low_stock" : "production";
    const options = packOptions(
      i,
      extraPacks.filter((p) => p.ingredient_id === i.ingredient_id),
      i.unit,
    );
    const priced = (p: Pack, n: number): SuggestedPick => ({
      packs: n,
      packQty: p.packQty,
      packUnit: p.packUnit,
      packLabel: p.label,
      ...(opts.withPrices ? { packPriceCents: p.priceCents } : {}),
    });
    let picks: SuggestedPick[];
    let over: number;
    const choice = options.length ? choosePacks(need, options) : null;
    if (choice) {
      picks = choice.picks.map((c) =>
        priced(
          options.find((o) => o.key === c.key)!,
          c.count,
        ),
      );
      over = r4(choice.over);
    } else {
      const pack = packFor(i, i);
      const n = pack.loose ? need : Math.ceil(need / pack.inStock - 1e-9);
      picks = [priced(pack, n)];
      over = r4(n * pack.inStock - need);
    }
    const first = picks[0]!;
    const key = i.vendor_id ?? "";
    let g = groups.get(key);
    if (!g)
      groups.set(key, (g = { vendorId: i.vendor_id, vendorName: i.vendor_name ?? "", leadTimeDays: i.lead_time_days ?? null, lines: [] }));
    const sorted = taken.sort((a, b) => a.day.localeCompare(b.day) || a.recipeName.localeCompare(b.recipeName));
    const neededBy = productionQty > 0 ? (sorted[0]?.day ?? null) : null;
    const orderBy = neededBy && g.leadTimeDays != null ? addDays(neededBy, -g.leadTimeDays) : null;
    g.lines.push({
      ingredientId: i.ingredient_id,
      itemId: i.id,
      name: i.name,
      sku: i.sku,
      unit: i.unit,
      total,
      onOrder: ordered,
      minQty: i.min_qty,
      parQty: i.par_qty,
      need,
      packs: first.packs,
      packQty: first.packQty,
      packUnit: first.packUnit,
      packLabel: first.packLabel,
      ...(opts.withPrices ? { packPriceCents: first.packPriceCents } : {}),
      picks,
      over,
      kind,
      lowQty,
      productionQty,
      plans: sorted,
      neededBy,
      orderBy,
      late: orderBy != null && orderBy < today,
    });
  }
  const out = [...groups.values()].sort((a, b) => (a.vendorId ? 0 : 1) - (b.vendorId ? 0 : 1) || a.vendorName.localeCompare(b.vendorName));
  if (opts.withPrices)
    for (const g of out)
      g.totalCents = Math.round(g.lines.reduce((t, l) => t + l.picks.reduce((u, p) => u + (p.packPriceCents ?? 0) * p.packs, 0), 0));
  return out;
}

// ---------------------------------------------------------------- orders

export interface OrderLine {
  id: string;
  ingredientId: string;
  name: string;
  sku: string | null;
  packs: number;
  packQty: number;
  packUnit: string;
  receivedPacks: number;
  /** Only with prices. */
  packPriceCents?: number | null;
}
export interface Order {
  id: string;
  siteId: string;
  vendorId: string | null;
  vendorName: string;
  status: PurchaseOrderStatus;
  note: string | null;
  sentVia: string | null;
  createdAt: number;
  createdBy: string | null;
  orderedAt: number | null;
  orderedBy: string | null;
  closedAt: number | null;
  closedBy: string | null;
  lines: OrderLine[];
  /** Only with prices: packs times pack price, lines without a price left out. */
  totalCents?: number;
  /** On a draft: production plans were made, changed or cancelled after the draft was, so what it asks for may be out of date. */
  plansChanged?: boolean;
  /** The site's name; set where one order is read (`getOrder`). */
  siteName?: string;
  /** The orders of other sites that go out with this one as one order to the supplier (same `group_id`), each with its lines. */
  together?: (Order & { siteName: string })[];
  /** On a draft with a supplier, only with prices: what the supplier's delivery conditions say about it. Advice, never a block. */
  advice?: OrderAdvice;
  /** On a draft with a supplier: the address its orders are mailed to, when one is typed. */
  vendorEmail?: string | null;
  /** On a draft: drafts for the same supplier at other sites that could go out with this one. */
  canJoin?: { id: string; siteId: string; siteName: string; lines: number }[];
}
export interface OrderLineInput {
  ingredientId: string;
  packs: number;
  packQty?: number | null;
  packUnit?: string | null;
}
export interface OrderInput {
  siteId?: string | null;
  vendorId?: string | null;
  note?: string | null;
  lines: OrderLineInput[];
}

async function cleanLines(scope: CompanyScope, lines: unknown): Promise<Omit<OrderLine, "id" | "receivedPacks">[]> {
  if (!Array.isArray(lines) || !lines.length) throw new InputError("Add at least one line to the order.", "lines");
  if (lines.length > 300) throw new InputError("An order has at most 300 lines.", "lines");
  const ings = new Map(
    (
      await scope
        .selectFrom("ingredients")
        .select(["id", "name", "sku", "pack_qty", "pack_unit", "pack_price_cents"])
        // What the kitchen makes itself is never ordered.
        .where("kind", "!=", "prep")
        .execute()
    ).map((i) => [i.id, i]),
  );
  const extras = await scope.selectFrom("ingredient_packs").select(["ingredient_id", "qty", "unit", "price_cents"]).execute();
  return lines.map((raw: OrderLineInput, n) => {
    const ing = ings.get(String(raw?.ingredientId ?? ""));
    if (!ing)
      throw new InputError(`Line ${n + 1}: choose an ingredient from the price list.`, `lines.${n}.ingredientId`, {
        key: "Line {{v1}}: choose an ingredient from the price list.",
        values: { v1: n + 1 },
      });
    const packs = Number(raw.packs);
    if (!(packs > 0 && packs <= 100_000))
      throw new InputError(`Line ${n + 1}: order more than 0.`, `lines.${n}.packs`, {
        key: "Line {{v1}}: order more than 0.",
        values: { v1: n + 1 },
      });
    let packQty = raw.packQty == null ? ing.pack_qty : Number(raw.packQty);
    let packUnit = raw.packUnit == null ? ing.pack_unit : String(raw.packUnit);
    if (packQty == null || !packUnit) {
      packQty = 1;
      packUnit = packUnit ?? "each";
    }
    if (!(packQty > 0 && packQty < 1_000_000))
      throw new InputError(`Line ${n + 1}: the pack size is more than 0.`, `lines.${n}.packQty`, {
        key: "Line {{v1}}: the pack size is more than 0.",
        values: { v1: n + 1 },
      });
    if (!isUnit(packUnit))
      throw new InputError(`Line ${n + 1}: choose a unit from the list.`, `lines.${n}.packUnit`, {
        key: "Line {{v1}}: choose a unit from the list.",
        values: { v1: n + 1 },
      });
    // The price list's price holds only for the price list's pack; another pack size has the price saved with it.
    const samePack = ing.pack_qty === packQty && ing.pack_unit === packUnit;
    const other = samePack ? undefined : extras.find((e) => e.ingredient_id === ing.id && e.qty === packQty && e.unit === packUnit);
    return {
      ingredientId: ing.id,
      name: ing.name,
      sku: ing.sku,
      packs: r4(packs),
      packQty,
      packUnit,
      packPriceCents: samePack ? ing.pack_price_cents : (other?.price_cents ?? null),
    };
  });
}

async function writeLines(scope: CompanyScope, orderId: string, lines: Omit<OrderLine, "id" | "receivedPacks">[]) {
  await scope.deleteFrom("purchase_order_lines").where("order_id", "=", orderId).execute();
  for (const [position, l] of lines.entries()) {
    await scope
      .insertInto("purchase_order_lines", {
        id: crypto.randomUUID(),
        order_id: orderId,
        position,
        ingredient_id: l.ingredientId,
        name: l.name,
        sku: l.sku,
        packs: l.packs,
        pack_qty: l.packQty,
        pack_unit: l.packUnit,
        pack_price_cents: l.packPriceCents ?? null,
        received_packs: 0,
      })
      .execute();
  }
}

const cleanNote = (v: unknown) => (v == null ? null : String(v).trim().slice(0, 500) || null);

/** A new draft order to one supplier (or none) for one site. */
export async function createOrder(scope: CompanyScope, input: OrderInput & { userId: string | null }): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  let vendorName = "";
  if (input.vendorId) {
    const v = await scope.selectFrom("vendors").select(["id", "name"]).where("id", "=", input.vendorId).executeTakeFirst();
    if (!v) throw new InputError("That supplier no longer exists.", "vendorId");
    vendorName = v.name;
  }
  const lines = await cleanLines(scope, input.lines);
  const id = crypto.randomUUID();
  await scope
    .insertInto("purchase_orders", {
      id,
      site_id: site.id,
      vendor_id: input.vendorId || null,
      vendor_name: vendorName,
      status: "draft",
      note: cleanNote(input.note),
      sent_via: null,
      created_at: Date.now(),
      created_by: input.userId,
      ordered_at: null,
      ordered_by: null,
      closed_at: null,
      closed_by: null,
      group_id: null,
    })
    .execute();
  await writeLines(scope, id, lines);
  return id;
}

async function head(scope: CompanyScope, id: string) {
  const o = await scope.selectFrom("purchase_orders").selectAll().where("id", "=", id).executeTakeFirst();
  if (!o) throw new InputError("That order doesn't exist.");
  return o;
}

/** Changes a draft: its lines and note. Sent orders are not changed; they are received or closed. */
export async function updateOrder(scope: CompanyScope, id: string, input: { note?: string | null; lines?: OrderLineInput[] }) {
  await scope.lock(`order:${id}`);
  const o = await head(scope, id);
  if (o.status !== "draft") throw new InputError("This order has been sent, so it can't be changed. Close it and make a new one.");
  if (input.lines !== undefined) await writeLines(scope, id, await cleanLines(scope, input.lines));
  if ("note" in input)
    await scope
      .updateTable("purchase_orders")
      .set({ note: cleanNote(input.note) })
      .where("id", "=", id)
      .execute();
}

/**
 * The order went out. `via` says how: "manual" (shared, printed or downloaded) or "email". An order that goes out together with
 * other sites' orders takes them along: they were one message to the supplier, so every draft of the group is marked.
 */
export async function markOrdered(scope: CompanyScope, id: string, input: { userId: string | null; via?: string | null }) {
  await scope.lock(`order:${id}`);
  const o = await head(scope, id);
  if (o.status !== "draft") throw new InputError("This order was already sent.");
  const via = (input.via ?? "manual") as OrderSender;
  if (!ORDER_SENDERS.includes(via)) throw new InputError("Choose how the order went out.", "via");
  let q = scope
    .updateTable("purchase_orders")
    .set({ status: "ordered", sent_via: via, ordered_at: Date.now(), ordered_by: input.userId })
    .where("status", "=", "draft");
  q = o.group_id ? q.where("group_id", "=", o.group_id) : q.where("id", "=", id);
  await q.execute();
}

/**
 * One order to a supplier for several sites: the draft `id` and the draft `otherId` (another site, the same supplier) go out together
 * from now on. Each stays its own order, with its own lines and its own delivery; what they share is the message to the supplier and
 * "ordered". Joining an order that is already in a group joins the whole group.
 */
export async function joinOrders(scope: CompanyScope, id: string, otherId: string): Promise<void> {
  if (id === otherId) throw new InputError("Choose the order of another site.", "orderId");
  // Always locked in the same order, so two people joining the same pair the other way round can't block each other.
  for (const x of [id, otherId].sort()) await scope.lock(`order:${x}`);
  const a = await head(scope, id);
  const b = await scope.selectFrom("purchase_orders").selectAll().where("id", "=", otherId).executeTakeFirst();
  if (!b) throw new InputError("That order doesn't exist.", "orderId");
  if (a.status !== "draft" || b.status !== "draft")
    throw new InputError("Only orders that were not sent yet can go out together.", "orderId");
  if (!a.vendor_id || a.vendor_id !== b.vendor_id)
    throw new InputError("Orders go out together only when they are for the same supplier.", "orderId");
  const mine = a.group_id
    ? await scope.selectFrom("purchase_orders").select(["id", "site_id"]).where("group_id", "=", a.group_id).execute()
    : [a];
  const theirs = b.group_id
    ? await scope.selectFrom("purchase_orders").select(["id", "site_id"]).where("group_id", "=", b.group_id).execute()
    : [b];
  if (a.group_id && a.group_id === b.group_id) return;
  if (mine.some((x) => theirs.some((y) => y.site_id === x.site_id)))
    throw new InputError("There is already an order for that site in this one. Put the lines in one order for the site first.", "orderId");
  const groupId = a.group_id ?? b.group_id ?? crypto.randomUUID();
  await scope
    .updateTable("purchase_orders")
    .set({ group_id: groupId })
    .where(
      "id",
      "in",
      [...mine, ...theirs].map((x) => x.id),
    )
    .execute();
}

/** Takes a draft out of the orders it goes out with. The last one left is an order on its own again. */
export async function leaveGroup(scope: CompanyScope, id: string): Promise<void> {
  await scope.lock(`order:${id}`);
  const o = await head(scope, id);
  if (!o.group_id) return;
  if (o.status !== "draft") throw new InputError("This order has been sent, so it stays with the orders it went out with.");
  await scope.updateTable("purchase_orders").set({ group_id: null }).where("id", "=", id).execute();
  const left = await scope.selectFrom("purchase_orders").select("id").where("group_id", "=", o.group_id).execute();
  if (left.length === 1) await scope.updateTable("purchase_orders").set({ group_id: null }).where("group_id", "=", o.group_id).execute();
}

/** A draft, or a sent order with nothing received yet, is cancelled. */
export async function cancelOrder(scope: CompanyScope, id: string, input: { userId: string | null }) {
  await scope.lock(`order:${id}`);
  const o = await head(scope, id);
  if (o.status === "received" || o.status === "cancelled") throw new InputError("This order is already closed.");
  const got = await scope
    .selectFrom("purchase_order_lines")
    .select("id")
    .where("order_id", "=", id)
    .where("received_packs", ">", 0)
    .executeTakeFirst();
  if (got) throw new InputError("Part of this order came in, so it can't be cancelled. Close it instead.");
  await scope
    .updateTable("purchase_orders")
    .set({ status: "cancelled", closed_at: Date.now(), closed_by: input.userId, group_id: null })
    .where("id", "=", id)
    .execute();
  // A cancelled order no longer goes out with the others; one left alone is an order on its own again.
  if (o.group_id) {
    const left = await scope.selectFrom("purchase_orders").select("id").where("group_id", "=", o.group_id).execute();
    if (left.length === 1) await scope.updateTable("purchase_orders").set({ group_id: null }).where("group_id", "=", o.group_id).execute();
  }
}

/** An id for one line of one delivery, so sending the same delivery twice receives it once. */
const lineEventId = (receiptId: string, lineId: string) => {
  const h = createHash("sha256").update(`${receiptId}|${lineId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export interface ReceiveResult {
  order: Order;
  received: { lineId: string; name: string; packs: number }[];
  /** Lines whose packs came in but couldn't go into stock: not counted here, or a unit that doesn't fit. */
  notInStock: { lineId: string; name: string; reason: "not_tracked" | "units_differ" }[];
  duplicate: boolean;
}

/**
 * A delivery for a sent order: packs per line go into stock (as "received", on
 * each item's first place). With `close`, or once every line is in, the order
 * is closed; what didn't come is left as it is on the order.
 */
export async function receiveOrder(
  scope: CompanyScope,
  id: string,
  input: {
    lines: { lineId: string; packs: number }[];
    close?: boolean;
    receiptId?: string | null;
    userId: string | null;
    withPrices?: boolean;
  },
): Promise<ReceiveResult> {
  if (input.receiptId != null && !ID.test(input.receiptId)) throw new InputError("The delivery id is not valid.", "receiptId");
  await scope.lock(`order:${id}`);
  const o = await head(scope, id);
  if (o.status !== "ordered")
    throw new InputError(o.status === "draft" ? "Mark the order as sent first." : "This order is already closed.");
  const lines = await scope.selectFrom("purchase_order_lines").selectAll().where("order_id", "=", id).orderBy("position").execute();
  const receiptId = input.receiptId ?? crypto.randomUUID();
  const result: Omit<ReceiveResult, "order"> = { received: [], notInStock: [], duplicate: false };
  const want = Array.isArray(input.lines) ? input.lines : [];
  for (const [n, w] of want.entries()) {
    const line = lines.find((l) => l.id === w?.lineId);
    if (!line)
      throw new InputError(`Line ${n + 1} is not on this order.`, `lines.${n}.lineId`, {
        key: "Line {{v1}} is not on this order.",
        values: { v1: n + 1 },
      });
    const packs = Number(w.packs);
    if (packs === 0) continue;
    if (!(packs > 0 && packs <= 100_000))
      throw new InputError(`${line.name}: enter how many packs came in.`, `lines.${n}.packs`, {
        key: "{{name}}: enter how many packs came in.",
        values: { name: line.name },
      });
    const r = await recordUsage(scope, {
      kind: "received",
      ingredientId: line.ingredient_id,
      qty: r4(packs * line.pack_qty),
      unit: line.pack_unit,
      siteId: o.site_id,
      userId: input.userId,
      note: `Order from ${o.vendor_name || "no supplier"}`,
      eventId: lineEventId(receiptId, line.id),
    });
    if (r.duplicate) {
      result.duplicate = true;
      continue;
    }
    const skip = r.skipped[0];
    if (skip && (skip.reason === "not_tracked" || skip.reason === "units_differ"))
      result.notInStock.push({ lineId: line.id, name: line.name, reason: skip.reason });
    line.received_packs = r4(line.received_packs + packs);
    await scope.updateTable("purchase_order_lines").set({ received_packs: line.received_packs }).where("id", "=", line.id).execute();
    result.received.push({ lineId: line.id, name: line.name, packs });
  }
  if (input.close || lines.every((l) => l.received_packs >= l.packs)) {
    await scope
      .updateTable("purchase_orders")
      .set({ status: "received", closed_at: Date.now(), closed_by: input.userId })
      .where("id", "=", id)
      .execute();
  }
  return { ...result, order: await getOrder(scope, id, { withPrices: input.withPrices }) };
}

function view(
  o: Awaited<ReturnType<typeof head>>,
  lines: {
    id: string;
    ingredient_id: string;
    name: string;
    sku: string | null;
    packs: number;
    pack_qty: number;
    pack_unit: string;
    pack_price_cents: number | null;
    received_packs: number;
  }[],
  withPrices?: boolean,
): Order {
  const order: Order = {
    id: o.id,
    siteId: o.site_id,
    vendorId: o.vendor_id,
    vendorName: o.vendor_name,
    status: o.status,
    note: o.note,
    sentVia: o.sent_via,
    createdAt: o.created_at,
    createdBy: o.created_by,
    orderedAt: o.ordered_at,
    orderedBy: o.ordered_by,
    closedAt: o.closed_at,
    closedBy: o.closed_by,
    lines: lines.map((l) => ({
      id: l.id,
      ingredientId: l.ingredient_id,
      name: l.name,
      sku: l.sku,
      packs: l.packs,
      packQty: l.pack_qty,
      packUnit: l.pack_unit,
      receivedPacks: l.received_packs,
      ...(withPrices ? { packPriceCents: l.pack_price_cents } : {}),
    })),
  };
  if (withPrices) order.totalCents = Math.round(lines.reduce((t, l) => t + (l.pack_price_cents ?? 0) * l.packs, 0));
  return order;
}

export async function getOrder(scope: CompanyScope, id: string, opts: { withPrices?: boolean } = {}): Promise<Order> {
  const o = await head(scope, id);
  const lines = await scope.selectFrom("purchase_order_lines").selectAll().where("order_id", "=", id).orderBy("position").execute();
  const order = view(o, lines, opts.withPrices);
  const siteNames = new Map((await scope.selectFrom("sites").select(["id", "name"]).execute()).map((x) => [x.id, x.name]));
  order.siteName = siteNames.get(o.site_id) ?? "";
  if (o.group_id) {
    const others = await scope
      .selectFrom("purchase_orders")
      .selectAll()
      .where("group_id", "=", o.group_id)
      .where("id", "!=", id)
      .orderBy("created_at")
      .orderBy("id")
      .execute();
    const theirLines = others.length
      ? await scope
          .selectFrom("purchase_order_lines")
          .selectAll()
          .where(
            "order_id",
            "in",
            others.map((x) => x.id),
          )
          .orderBy("position")
          .execute()
      : [];
    order.together = others.map((x) => ({
      ...view(
        x,
        theirLines.filter((l) => l.order_id === x.id),
        opts.withPrices,
      ),
      siteName: siteNames.get(x.site_id) ?? "",
    }));
  }
  if (o.status === "draft") {
    order.plansChanged = (await plansChangedAfter(scope, o.created_at)).length > 0;
    // What the supplier's conditions say about it: only for whoever sees prices, since it is all amounts.
    if (o.vendor_id && opts.withPrices) {
      const advice = await orderAdvice(scope, {
        id,
        siteId: o.site_id,
        vendorId: o.vendor_id,
        totalCents: (order.totalCents ?? 0) + (order.together ?? []).reduce((t, x) => t + (x.totalCents ?? 0), 0),
        ingredientIds: lines.map((l) => l.ingredient_id),
      });
      if (advice) order.advice = advice;
    }
    if (o.vendor_id) {
      order.vendorEmail =
        (await scope.selectFrom("vendors").select("order_email").where("id", "=", o.vendor_id).executeTakeFirst())?.order_email ?? null;
      const taken = new Set([o.site_id, ...(order.together ?? []).map((x) => x.siteId)]);
      const drafts = await scope
        .selectFrom("purchase_orders")
        .select(["id", "site_id", "group_id"])
        .where("status", "=", "draft")
        .where("vendor_id", "=", o.vendor_id)
        .where("id", "!=", id)
        .orderBy("created_at")
        .orderBy("id")
        .execute();
      const open = drafts.filter((x) => !taken.has(x.site_id) && (!x.group_id || x.group_id !== o.group_id));
      if (open.length) {
        const counts = await scope
          .selectFrom("purchase_order_lines")
          .select("order_id")
          .where(
            "order_id",
            "in",
            open.map((x) => x.id),
          )
          .execute();
        order.canJoin = open.map((x) => ({
          id: x.id,
          siteId: x.site_id,
          siteName: siteNames.get(x.site_id) ?? "",
          lines: counts.filter((l) => l.order_id === x.id).length,
        }));
      }
    }
  }
  return order;
}

/** Orders at a site, newest first: drafts and sent ones always, closed ones from the last 60 days. */
export async function listOrders(
  scope: CompanyScope,
  opts: { siteId?: string | null; withPrices?: boolean; now?: number } = {},
): Promise<Order[]> {
  const site = await siteOf(scope, opts.siteId);
  const since = (opts.now ?? Date.now()) - 60 * 86_400_000;
  const orders = await scope
    .selectFrom("purchase_orders")
    .selectAll()
    .where("site_id", "=", site.id)
    .where((eb) => eb.or([eb("status", "in", ["draft", "ordered"]), eb("closed_at", ">=", since)]))
    .orderBy("created_at", "desc")
    .limit(100)
    .execute();
  if (!orders.length) return [];
  const lines = await scope
    .selectFrom("purchase_order_lines")
    .selectAll()
    .where(
      "order_id",
      "in",
      orders.map((o) => o.id),
    )
    .orderBy("position")
    .execute();
  const drafts = orders.filter((o) => o.status === "draft");
  const changed = drafts.length ? await plansChangedAfter(scope, Math.min(...drafts.map((o) => o.created_at))) : [];
  return orders.map((o) => {
    const order = view(
      o,
      lines.filter((l) => l.order_id === o.id),
      opts.withPrices,
    );
    if (o.status === "draft") order.plansChanged = changed.some((at) => at > o.created_at);
    return order;
  });
}

/** The orders that go out together as rows for one spreadsheet: the same columns as one order, with the site each line is for in front. */
export function togetherTable(o: Order): Report {
  const all = [o, ...(o.together ?? [])];
  const one = orderTable(o);
  return {
    columns: [["site", "Deliver to"], ...one.columns],
    rows: all.flatMap((x) => orderTable(x).rows.map((r) => ({ site: x.siteName ?? "", ...r }))),
  };
}

/** The order as rows for a spreadsheet; prices only when the order carries them. */
export function orderTable(o: Order): Report {
  const priced = o.totalCents !== undefined;
  return {
    columns: [
      ["sku", "Article number"],
      ["item", "Item"],
      ["packs", "Packs"],
      ["pack", "Pack"],
      ...(priced
        ? ([
            ["price", "Price per pack"],
            ["total", "Total"],
          ] as [string, string][])
        : []),
    ],
    rows: o.lines.map((l) => ({
      sku: l.sku ?? "",
      item: l.name,
      packs: l.packs,
      pack: `${r4(l.packQty)} ${l.packUnit}`,
      ...(priced
        ? {
            price: l.packPriceCents == null ? null : l.packPriceCents / 100,
            total: l.packPriceCents == null ? null : Math.round(l.packPriceCents * l.packs) / 100,
          }
        : {}),
    })),
  };
}
