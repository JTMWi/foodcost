import type { CompanyScope } from "@foodcost/db";
import { convertQty, convertVia, ingredientAmounts, type IngredientAmount } from "@foodcost/costing";
import { loadPriceBook, type Report } from "@foodcost/kitchen";
import { onOrder, packFor, packOptions } from "./orders.ts";
import { choosePacks } from "./packs.ts";
import { siteOf } from "./stock.ts";

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** One dish of the meal plan that has a recipe: what is cooked, when and how many servings. */
export interface ShoppingDish {
  recipeId: string;
  recipeName: string;
  day: string;
  servings: number;
}
export interface ShoppingPick {
  packs: number;
  packQty: number;
  packUnit: string;
  packLabel: string;
  /** Only with prices. */
  packPriceCents?: number | null;
}
export interface ShoppingLine {
  ingredientId: string;
  name: string;
  vendorId: string | null;
  vendorName: string;
  groupName: string;
  /** The unit the figures below are in: the stock unit where the site counts the ingredient, else the unit of its pack. */
  unit: string;
  /** What the dishes take. */
  demand: number;
  /** In stock now and on order, where the site counts the ingredient (else 0). */
  have: number;
  onOrder: number;
  /** What is left to buy: the demand less what is here, never below 0. */
  need: number;
  /** Whether the site counts this ingredient, so that `have` means something. */
  counted: boolean;
  /** Whole supplier packs for `need`; empty when nothing is to be bought or no pack is known (then buy `need` as it is). */
  picks: ShoppingPick[];
  over: number;
  /** Amounts that cannot be turned into `unit` (a pinch, a bunch): shown as they are, never added. */
  other: { qty: number; unit: string }[];
  /** The dishes that use it, by recipe name. */
  recipes: string[];
}
export interface Shopping {
  siteId: string;
  lines: ShoppingLine[];
  /** Dishes whose recipe could not be worked out (no servings or no yield). */
  left: string[];
  totalCents?: number;
}

/**
 * What a week of the meal plan needs from the shop (phase 3): each dish's recipe worked out for its servings like a planned batch is, groups taken
 * as their default ingredient, a recipe the site keeps ready-made taken from that stock. Netted against what the site holds and has on order,
 * in whole supplier packs (the same pack rule as the order suggestions). Worked out on every ask; nothing is stored, ordered or moved.
 */
export async function shoppingList(
  scope: CompanyScope,
  opts: { siteId: string; dishes: ShoppingDish[]; withPrices?: boolean },
): Promise<Shopping> {
  const site = await siteOf(scope, opts.siteId);
  const book = await loadPriceBook(scope);
  const heldHere = new Set(
    (
      await scope
        .selectFrom("stock_items")
        .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
        .select("stock_items.ingredient_id")
        .where("stock_items.site_id", "=", site.id)
        .where("stock_items.archived_at", "is", null)
        .where("ingredients.kind", "=", "prep")
        .execute()
    ).map((r) => r.ingredient_id),
  );
  const held = (recipeId: string) => {
    const ref = book.prepOf(recipeId);
    return ref && heldHere.has(ref) ? ref : null;
  };
  const groups = new Map(
    (await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute()).map((g) => [
      g.id,
      g.default_ingredient_id,
    ]),
  );

  const taken = new Map<string, { amounts: IngredientAmount[]; recipes: Set<string> }>();
  const left: string[] = [];
  for (const d of opts.dishes) {
    const x = ingredientAmounts(book, d.recipeId, d.servings, [], held);
    if (x.problems.length && !x.amounts.length) {
      if (!left.includes(d.recipeName)) left.push(d.recipeName);
      continue;
    }
    for (const a of x.amounts) {
      const id = groups.has(a.ref) ? groups.get(a.ref) : a.ref;
      if (!id) continue;
      const t = taken.get(id) ?? { amounts: [], recipes: new Set<string>() };
      t.amounts.push(a);
      t.recipes.add(d.recipeName);
      taken.set(id, t);
    }
  }
  if (!taken.size) return { siteId: site.id, lines: [], left };

  const ids = [...taken.keys()];
  const ings = await scope
    .selectFrom("ingredients")
    .leftJoin("vendors", "vendors.id", "ingredients.vendor_id")
    .leftJoin("ingredient_groups", "ingredient_groups.id", "ingredients.group_id")
    .select([
      "ingredients.id",
      "ingredients.name",
      "ingredients.kind",
      "ingredients.pack_qty",
      "ingredients.pack_unit",
      "ingredients.pack_price_cents",
      "ingredients.vendor_id",
      "vendors.name as vendor_name",
      "ingredient_groups.name as group_name",
    ])
    .where("ingredients.id", "in", ids)
    .execute();
  const items = await scope
    .selectFrom("stock_items")
    .select(["id", "ingredient_id", "unit", "pack_name", "pack_size"])
    .where("site_id", "=", site.id)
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
  const extras = await scope
    .selectFrom("ingredient_packs")
    .select(["id", "ingredient_id", "qty", "unit", "price_cents"])
    .where("ingredient_id", "in", ids)
    .execute();
  const coming = await onOrder(scope, site.id);

  const lines: ShoppingLine[] = [];
  for (const ing of ings) {
    if (ing.kind === "prep") continue; // what the kitchen makes itself is made, not bought
    const t = taken.get(ing.id)!;
    const item = items.find((i) => i.ingredient_id === ing.id);
    const unit = item?.unit ?? ing.pack_unit ?? t.amounts[0]!.unit;
    let demand = 0;
    const other: { qty: number; unit: string }[] = [];
    for (const a of t.amounts) {
      const c = convertVia(a.qty, a.unit, unit, book.nutrition(ing.id));
      if (c == null) {
        const same = other.find((o) => o.unit === a.unit);
        if (same) same.qty = r4(same.qty + a.qty);
        else other.push({ qty: r4(a.qty), unit: a.unit });
      } else demand += c;
    }
    demand = r4(demand);
    const have = item ? r4(levels.filter((l) => l.stock_item_id === item.id).reduce((s, l) => s + l.qty, 0)) : 0;
    const ordered = item
      ? r4(coming.filter((c) => c.ingredientId === ing.id).reduce((s, c) => s + (convertQty(c.qty, c.unit, unit) ?? 0), 0))
      : 0;
    const need = r4(Math.max(0, demand - have - ordered));
    let picks: ShoppingPick[] = [];
    let over = 0;
    if (need > 0) {
      const shape = item ?? { unit, pack_name: null, pack_size: null };
      const options = packOptions(
        ing,
        extras.filter((e) => e.ingredient_id === ing.id),
        unit,
      );
      const choice = options.length ? choosePacks(need, options) : null;
      const priced = (p: { packQty: number; packUnit: string; label: string; priceCents: number | null }, n: number): ShoppingPick => ({
        packs: n,
        packQty: p.packQty,
        packUnit: p.packUnit,
        packLabel: p.label,
        ...(opts.withPrices ? { packPriceCents: p.priceCents } : {}),
      });
      if (choice) {
        picks = choice.picks.map((c) =>
          priced(
            options.find((o) => o.key === c.key)!,
            c.count,
          ),
        );
        over = r4(choice.over);
      } else {
        const pack = packFor(ing, shape);
        if (!pack.loose) {
          const n = Math.ceil(need / pack.inStock - 1e-9);
          picks = [priced(pack, n)];
          over = r4(n * pack.inStock - need);
        }
      }
    }
    lines.push({
      ingredientId: ing.id,
      name: ing.name,
      vendorId: ing.vendor_id,
      vendorName: ing.vendor_name ?? "",
      groupName: ing.group_name ?? "",
      unit,
      demand,
      have,
      onOrder: ordered,
      need,
      counted: item != null,
      picks,
      over,
      other,
      recipes: [...t.recipes].sort(),
    });
  }
  lines.sort((a, b) => a.name.localeCompare(b.name));
  const out: Shopping = { siteId: site.id, lines, left };
  if (opts.withPrices)
    out.totalCents = Math.round(lines.reduce((t, l) => t + l.picks.reduce((u, p) => u + (p.packPriceCents ?? 0) * p.packs, 0), 0));
  return out;
}

/** The list as rows for a spreadsheet; prices only when the list carries them. */
export function shoppingTable(list: Shopping): Report {
  const priced = list.totalCents !== undefined;
  return {
    columns: [
      ["supplier", "Supplier"],
      ["group", "Group"],
      ["item", "Item"],
      ["need", "To buy"],
      ["unit", "Unit"],
      ["packs", "Packs"],
      ["demand", "Needed for the plan"],
      ["have", "In stock"],
      ["ordered", "On order"],
      ...(priced ? ([["total", "Total"]] as [string, string][]) : []),
    ],
    rows: list.lines.map((l) => ({
      supplier: l.vendorName,
      group: l.groupName,
      item: l.name,
      need: l.need,
      unit: l.unit,
      packs: l.picks.map((p) => `${p.packs} x ${r4(p.packQty)} ${p.packUnit}`).join(" + "),
      demand: l.demand,
      have: l.have,
      ordered: l.onOrder,
      ...(priced
        ? {
            total: l.picks.some((p) => p.packPriceCents != null)
              ? l.picks.reduce((t, p) => t + ((p.packPriceCents ?? 0) * p.packs) / 100, 0)
              : null,
          }
        : {}),
    })),
  };
}
