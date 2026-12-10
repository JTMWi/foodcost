import type { CompanyScope } from "@foodcost/db";
import {
  ingredientLineCost,
  ingredientRefs,
  netFromGross,
  recipeTotals,
  subRecipeCost,
  unitPrice,
  type Pack,
  type PriceBook,
} from "@foodcost/costing";
import { CHANNELS } from "./menu.ts";
import { loadPriceBook } from "./pricebook.ts";

/**
 * What new pack prices would do to every recipe and dish: cost per serving,
 * cost per dish and margin, before and after. Nothing is saved; the invoice
 * import shows this before and after applying. Ported from impactOf in
 * legacy/invoice.js. Money in cents.
 */
export interface Delta {
  old: number | null;
  new: number | null;
  change: number | null;
  percent: number | null;
}
export interface PriceChangeIn {
  /** null for an ingredient that doesn't exist yet. */
  ingredientId: string | null;
  name: string;
  before: Pack | null;
  after: Pack;
}
export interface Impact {
  summary: {
    ingredients: number;
    newIngredients: number;
    recipes: number;
    menuItems: number;
    recipesCostUp: number;
    recipesCostDown: number;
    menuItemsMarginDown: number;
    menuItemsMarginUp: number;
  };
  ingredients: {
    ingredientId: string | null;
    name: string;
    created: boolean;
    before: Pack | null;
    after: Pack;
    unitChange: (Delta & { per: "kg" | "l" | "each" }) | null;
  }[];
  recipes: {
    id: string;
    name: string;
    servings: number;
    ingredients: string[];
    costPerServing: Delta;
    incomplete: { old: boolean; new: boolean };
  }[];
  menuItems: {
    id: string;
    name: string;
    category: string;
    ingredients: string[];
    netPriceCents: number | null;
    cost: Delta;
    margin: Delta;
    marginPercent: Delta;
    foodCostPercent: Delta;
    incomplete: { old: boolean; new: boolean };
  }[];
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const pct = (o: number | null, n: number | null) => (o != null && n != null && o !== 0 ? r4(((n - o) / Math.abs(o)) * 100) : null);
const delta = (o: number | null, n: number | null): Delta => ({
  old: o == null ? null : r4(o),
  new: n == null ? null : r4(n),
  change: o == null || n == null ? null : r4(n - o),
  percent: pct(o, n),
});
const samePack = (a: Pack | null, b: Pack) => !!a && a.priceCents === b.priceCents && a.packQty === b.packQty && a.packUnit === b.packUnit;

/** A price book with some ingredients' packs replaced; a group follows its usual ingredient. */
export function withPacks<B extends PriceBook>(book: B, packs: Map<string, Pack>, groupDefaults: Map<string, string | null>): B {
  return { ...book, pack: (ref: string) => packs.get(ref) ?? packs.get(groupDefaults.get(ref) ?? "") ?? book.pack(ref) };
}

export async function priceChangeImpact(
  scope: CompanyScope,
  changes: PriceChangeIn[],
  opts: { pricesIncludeTax: boolean },
): Promise<Impact> {
  const before = await loadPriceBook(scope);
  const groupDefaults = new Map(
    (await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute()).map((g) => [
      g.id,
      g.default_ingredient_id,
    ]),
  );
  const packs = new Map<string, Pack>();
  const ingredients: Impact["ingredients"] = [];
  const changedNames = new Map<string, string>();
  for (const c of changes) {
    if (c.ingredientId && samePack(c.before, c.after)) continue;
    if (c.ingredientId) {
      packs.set(c.ingredientId, c.after);
      changedNames.set(c.ingredientId, c.name);
    }
    const uo = c.before ? unitPrice(c.before) : null;
    const un = unitPrice(c.after);
    ingredients.push({
      ingredientId: c.ingredientId,
      name: c.name,
      created: !c.ingredientId,
      before: c.before,
      after: c.after,
      unitChange: uo && un && uo.per === un.per ? { ...delta(uo.cents, un.cents), per: un.per } : null,
    });
  }
  const after = withPacks(before, packs, groupDefaults);
  const resolve = (ref: string) => (packs.has(ref) || !groupDefaults.has(ref) ? ref : (groupDefaults.get(ref) ?? ref));
  const usedNames = (refs: string[]) => [...new Set(refs.map(resolve).filter((r) => changedNames.has(r)))].map((r) => changedNames.get(r)!);

  const recipes: Impact["recipes"] = [];
  const recipeUses = new Map<string, string[]>();
  const rows = await scope.selectFrom("recipes").select(["id", "name", "servings"]).where("archived_at", "is", null).execute();
  for (const r of rows) {
    const rec = before.recipe(r.id);
    if (!rec) continue;
    const names = usedNames(ingredientRefs(before, rec));
    recipeUses.set(r.id, names);
    if (!names.length) continue;
    const x = recipeTotals(before, rec);
    const y = recipeTotals(after, rec);
    if (x.perServingCents === y.perServingCents && x.incompleteLines === y.incompleteLines) continue;
    recipes.push({
      id: r.id,
      name: r.name,
      servings: r.servings,
      ingredients: names,
      costPerServing: delta(x.perServingCents, y.perServingCents),
      incomplete: { old: x.incompleteLines > 0, new: y.incompleteLines > 0 },
    });
  }

  const menuItems: Impact["menuItems"] = [];
  const items = await scope.selectFrom("menu_items").select(["id", "name", "category"]).where("archived_at", "is", null).execute();
  const comps = items.length
    ? await scope
        .selectFrom("menu_item_components")
        .selectAll()
        .where(
          "menu_item_id",
          "in",
          items.map((i) => i.id),
        )
        .orderBy("position")
        .execute()
    : [];
  const prices = items.length
    ? await scope
        .selectFrom("menu_item_prices")
        .selectAll()
        .where(
          "menu_item_id",
          "in",
          items.map((i) => i.id),
        )
        .execute()
    : [];
  const dishCost = (book: PriceBook, id: string) => {
    let cents = 0;
    let incomplete = false;
    for (const c of comps) {
      if (c.menu_item_id !== id) continue;
      const r = c.recipe_id
        ? subRecipeCost(book, { kind: "recipe", recipeId: c.recipe_id, servings: c.qty }, {}, [])
        : ingredientLineCost(book, { kind: "ingredient", ref: c.ingredient_id!, qty: c.qty, unit: c.unit });
      if (r.cents == null) incomplete = true;
      else {
        cents += r.cents;
        if ("incomplete" in r && r.incomplete) incomplete = true;
      }
    }
    return { cents, incomplete };
  };
  for (const m of items) {
    const names = new Set<string>();
    for (const c of comps) {
      if (c.menu_item_id !== m.id) continue;
      if (c.recipe_id)
        for (const n of recipeUses.get(c.recipe_id) ??
          usedNames(before.recipe(c.recipe_id) ? ingredientRefs(before, before.recipe(c.recipe_id)!) : []))
          names.add(n);
      else for (const n of usedNames([c.ingredient_id!])) names.add(n);
    }
    if (!names.size) continue;
    const x = dishCost(before, m.id);
    const y = dishCost(after, m.id);
    if (x.cents === y.cents && x.incomplete === y.incomplete) continue;
    // The first sales channel with a price (dine in, takeaway, delivery), without VAT.
    const p = prices.filter((q) => q.menu_item_id === m.id).sort((a, b) => CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel))[0];
    const net = p ? (opts.pricesIncludeTax ? netFromGross(p.price_cents, p.vat_percent) : p.price_cents) : null;
    const margin = (cost: number) => (net ? net - cost : null);
    const marginPct = (cost: number) => (net ? ((net - cost) / net) * 100 : null);
    const foodPct = (cost: number) => (net && cost ? (cost / net) * 100 : null);
    menuItems.push({
      id: m.id,
      name: m.name,
      category: m.category ?? "",
      ingredients: [...names],
      netPriceCents: net,
      cost: delta(x.cents, y.cents),
      margin: delta(margin(x.cents), margin(y.cents)),
      marginPercent: delta(marginPct(x.cents), marginPct(y.cents)),
      foodCostPercent: delta(foodPct(x.cents), foodPct(y.cents)),
      incomplete: { old: x.incomplete, new: y.incomplete },
    });
  }

  const big = (o: { costPerServing?: Delta; cost?: Delta }) => Math.abs((o.costPerServing ?? o.cost)?.change ?? 0);
  recipes.sort((p, q) => big(q) - big(p) || p.name.localeCompare(q.name));
  menuItems.sort((p, q) => big(q) - big(p) || p.name.localeCompare(q.name));
  ingredients.sort((p, q) => Math.abs(q.unitChange?.percent ?? 0) - Math.abs(p.unitChange?.percent ?? 0) || p.name.localeCompare(q.name));
  return {
    summary: {
      ingredients: ingredients.length,
      newIngredients: ingredients.filter((i) => i.created).length,
      recipes: recipes.length,
      menuItems: menuItems.length,
      recipesCostUp: recipes.filter((r) => (r.costPerServing.change ?? 0) > 0).length,
      recipesCostDown: recipes.filter((r) => (r.costPerServing.change ?? 0) < 0).length,
      menuItemsMarginDown: menuItems.filter((m) => (m.margin.change ?? 0) < 0).length,
      menuItemsMarginUp: menuItems.filter((m) => (m.margin.change ?? 0) > 0).length,
    },
    ingredients,
    recipes,
    menuItems,
  };
}
