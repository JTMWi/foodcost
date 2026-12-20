import type { CompanyScope } from "@foodcost/db";
import { netFromGross, recipeTotals, unitPrice, type AllergenInfo, type Nutrition } from "@foodcost/costing";
import { allergenInfoOf } from "./catalog.ts";
import { loadPriceBook, partServings, type KitchenBook } from "./pricebook.ts";

export interface IngredientListItem {
  id: string;
  name: string;
  category: string | null;
  groupId: string | null;
  /** "supply": counted in stock, never offered in recipes. */
  kind: "food" | "supply";
  /** Shown to everyone, cooks included: null means not checked yet. */
  allergens: AllergenInfo | null;
  /** Who saved the allergen list, when and from where (ADR 0028); null while nobody did, or for a list saved before this was recorded. */
  allergenCheck: { byUserId: string | null; at: number | null; source: string | null; recheckAt: number | null } | null;
  /** Someone said "contains none" for an ingredient nobody checked, and it waits for a person who may confirm (ADR 0028). */
  proposal: { byUserId: string | null; at: number } | null;
  nutrition: Nutrition | null;
  /** How many days it keeps, when someone said. */
  shelfLifeDays?: number | null;
  /** The usual yield in percent, when someone said; recipe lines without a yield of their own take it. */
  yieldPercent?: number | null;
  /** Price fields are left out for roles that may not see prices. */
  vendorId?: string | null;
  vendorName?: string | null;
  sku?: string | null;
  pack?: { priceCents: number | null; qty: number | null; unit: string | null };
  unitPrice?: { cents: number; per: "kg" | "l" | "each" } | null;
}

export async function listIngredients(scope: CompanyScope, opts: { withPrices: boolean }): Promise<IngredientListItem[]> {
  // What the kitchen makes itself and keeps in stock (kind "prep") is not on the price list: it is listed with the stock.
  const rows = (
    await scope
      .selectFrom("ingredients")
      .selectAll()
      .where("archived_at", "is", null)
      .where("kind", "!=", "prep")
      .orderBy("name_key")
      .execute()
  ).map((r) => ({ ...r, kind: r.kind as "food" | "supply" }));
  const vendorNames = new Map(
    opts.withPrices ? (await scope.selectFrom("vendors").select(["id", "name"]).execute()).map((v) => [v.id, v.name]) : [],
  );
  return rows.map((r) => {
    const base: IngredientListItem = {
      id: r.id,
      name: r.name,
      category: r.category,
      groupId: r.group_id,
      kind: r.kind,
      allergens: allergenInfoOf(r),
      allergenCheck:
        r.allergens == null
          ? null
          : { byUserId: r.allergens_by, at: r.allergens_at, source: r.allergens_source, recheckAt: r.allergens_recheck_at },
      proposal:
        r.allergens == null && r.allergens_proposed_at != null ? { byUserId: r.allergens_proposed_by, at: r.allergens_proposed_at } : null,
      nutrition: r.nutrition ? JSON.parse(r.nutrition) : null,
      shelfLifeDays: r.shelf_life_days,
      yieldPercent: r.yield_percent,
    };
    if (!opts.withPrices) return base;
    const pack = { priceCents: r.pack_price_cents, qty: r.pack_qty, unit: r.pack_unit };
    return {
      ...base,
      vendorId: r.vendor_id,
      vendorName: r.vendor_id ? (vendorNames.get(r.vendor_id) ?? null) : null,
      sku: r.sku,
      pack,
      unitPrice:
        r.pack_price_cents != null && r.pack_qty != null && r.pack_unit
          ? unitPrice({ priceCents: r.pack_price_cents, packQty: r.pack_qty, packUnit: r.pack_unit })
          : null,
    };
  });
}

export interface RecipeListItem {
  id: string;
  name: string;
  servings: number;
  /** How much the whole recipe makes, when it says: another recipe can then use part of it by amount. */
  yield: { qty: number; unit: string } | null;
  /** The main photo's image id, if any. */
  photo: string | null;
  perServingCents?: number | null;
  incompleteLines?: number;
  /**
   * Food cost % of the dish that is just this recipe (a menu item with this recipe as its only part). Worked out on
   * the price with the highest VAT %, which leaves the lowest margin; with several such dishes, the highest %.
   * Null when no such dish has a price, or the recipe's cost is not complete.
   */
  foodCostPercent?: number | null;
  /**
   * Why there is no food cost % while the cost is complete: `no_dish` (no menu item sells this recipe alone), `no_price`
   * (a dish that sells it alone has no price yet), `mixed` (it is only part of a dish with other parts).
   */
  foodCostWhy?: "no_dish" | "no_price" | "mixed";
}

export async function listRecipes(
  scope: CompanyScope,
  opts: { withCosts: boolean; pricesIncludeTax?: boolean },
): Promise<RecipeListItem[]> {
  const rows = (
    await scope
      .selectFrom("recipes")
      .select(["id", "name", "servings", "photos", "yield_qty", "yield_unit"])
      .where("archived_at", "is", null)
      .orderBy("name")
      .execute()
  ).map(({ photos, yield_qty, yield_unit, ...r }) => ({
    ...r,
    yield: yield_qty != null && yield_unit ? { qty: yield_qty, unit: yield_unit } : null,
    photo: photos ? ((JSON.parse(photos) as string[])[0] ?? null) : null,
  }));
  if (!opts.withCosts) return rows;
  const book = await loadPriceBook(scope);
  const dishes = await dishPrices(scope, book, opts.pricesIncludeTax ?? true);
  return rows.map((r) => {
    const t = recipeTotals(book, book.recipe(r.id)!);
    const pct = t.incompleteLines === 0 && t.perServingCents != null ? foodCostPercentOf(t.perServingCents, dishes.out.get(r.id)) : null;
    const complete = t.incompleteLines === 0 && t.perServingCents != null;
    const why = complete && pct == null ? (dishes.why.get(r.id) ?? "no_dish") : undefined;
    return {
      ...r,
      perServingCents: t.perServingCents,
      incompleteLines: t.incompleteLines,
      foodCostPercent: pct,
      ...(why ? { foodCostWhy: why } : {}),
    };
  });
}

/**
 * For each recipe, the net price of every menu item that sells just that recipe (it is the item's only part), with
 * the servings the item takes. Per item the price with the highest VAT % is used (then the lowest net price): that
 * is the channel with the lowest margin.
 */
async function dishPrices(scope: CompanyScope, book: KitchenBook, pricesIncludeTax: boolean) {
  const parts = await scope
    .selectFrom("menu_item_components")
    .innerJoin("menu_items", "menu_items.id", "menu_item_components.menu_item_id")
    .select([
      "menu_item_components.menu_item_id as item",
      "menu_item_components.recipe_id as recipe",
      "menu_item_components.qty as qty",
      "menu_item_components.unit as unit",
    ])
    .where("menu_items.archived_at", "is", null)
    .execute();
  const count = new Map<string, number>();
  for (const p of parts) count.set(p.item, (count.get(p.item) ?? 0) + 1);
  const prices = await scope.selectFrom("menu_item_prices").select(["menu_item_id", "price_cents", "vat_percent"]).execute();
  const out = new Map<string, { netCents: number; servings: number }[]>();
  const why = new Map<string, "no_price" | "mixed">();
  for (const p of parts) {
    if (p.recipe && count.get(p.item) !== 1 && !why.has(p.recipe)) why.set(p.recipe, "mixed");
    if (!p.recipe || count.get(p.item) !== 1 || !(p.qty > 0)) continue;
    // Servings, or an amount of what the recipe makes turned into servings.
    const servings = partServings(book, { recipe_id: p.recipe, ingredient_id: null, qty: p.qty, unit: p.unit }).servings;
    if (!servings) continue;
    const mine = prices
      .filter((x) => x.menu_item_id === p.item)
      .map((x) => ({ vat: x.vat_percent, net: pricesIncludeTax ? netFromGross(x.price_cents, x.vat_percent) : x.price_cents }))
      .filter((x) => x.net > 0)
      .sort((a, b) => b.vat - a.vat || a.net - b.net);
    if (!mine[0]) {
      why.set(p.recipe, "no_price");
      continue;
    }
    out.set(p.recipe, [...(out.get(p.recipe) ?? []), { netCents: mine[0].net, servings }]);
  }
  return { out, why };
}

function foodCostPercentOf(perServingCents: number, dishes: { netCents: number; servings: number }[] | undefined): number | null {
  if (!dishes?.length || !perServingCents) return null;
  return Math.max(...dishes.map((d) => ((perServingCents * d.servings) / d.netCents) * 100));
}
