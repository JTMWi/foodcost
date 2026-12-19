import type { CompanyScope } from "@foodcost/db";
import {
  recipeTotals,
  subServings,
  type AllergenBook,
  type AllergenInfo,
  type Nutrition,
  type NutritionBook,
  type Pack,
  type PriceBook,
  type Recipe,
  type RecipeLine,
} from "@foodcost/costing";
import { allergenInfoOf } from "./catalog.ts";

/** The unit of a line that takes servings of another recipe; any other unit on such a line is an amount of what it makes. */
export const SERVING = "serving";

/** A part of a dish as it is stored (`menu_item_components`). */
export interface PartRow {
  recipe_id: string | null;
  ingredient_id: string | null;
  qty: number;
  unit: string;
}

/**
 * A dish's part as the costing rules read it. A recipe part takes servings (unit "serving") or an amount of what the
 * recipe makes ("150 g of the stew"), exactly like a recipe line that names another recipe. Every reader of a dish's
 * parts goes through here, so cost, labels, trends and stock use all take the same share.
 */
export function partLine(c: PartRow): RecipeLine {
  if (!c.recipe_id) return { kind: "ingredient", ref: c.ingredient_id!, qty: c.qty, unit: c.unit };
  return c.unit === SERVING
    ? { kind: "recipe", recipeId: c.recipe_id, servings: c.qty }
    : { kind: "recipe", recipeId: c.recipe_id, servings: 0, amount: { qty: c.qty, unit: c.unit } };
}

/** How many servings of its recipe a recipe part takes, and why not when that can't be worked out. */
export function partServings(book: Pick<PriceBook, "recipe">, c: PartRow) {
  return subServings(book, partLine(c) as Extract<RecipeLine, { kind: "recipe" }>);
}

/** A dish's part for the label rules (allergens, nutrition): a recipe part in servings. */
export function labelPart(
  book: Pick<PriceBook, "recipe">,
  c: PartRow,
): { recipeId: string; qty: number } | { ref: string; qty: number; unit: string } {
  // An amount that can't be turned into servings (the recipe lost its yield) still names its recipe, so its
  // allergens count; it adds no nutrition.
  return c.recipe_id
    ? { recipeId: c.recipe_id, qty: partServings(book, c).servings ?? 0 }
    : { ref: c.ingredient_id!, qty: c.qty, unit: c.unit };
}

export type KitchenBook = PriceBook &
  AllergenBook &
  NutritionBook & {
    name(ref: string): string;
    /** The ingredient that stands for a recipe in stock (kind "prep"), when it has one. */
    prepOf(recipeId: string): string | null;
    /** The usual yield in percent of an ingredient (a group: its usual ingredient's), when one was said. */
    usualYield(ref: string): number | null;
  };

/**
 * An ingredient's pack as the costing rules take it, with what the ingredient weighs (kept with its
 * nutrition). Every pack is built here, so a line in spoons or pieces is costed the same everywhere.
 */
export function packOfRow(i: {
  pack_price_cents: number | null;
  pack_qty: number | null;
  pack_unit: string | null;
  nutrition: string | null;
}): Pack | null {
  if (i.pack_price_cents == null || i.pack_qty == null || !i.pack_unit) return null;
  const n = i.nutrition ? (JSON.parse(i.nutrition) as Nutrition) : null;
  return {
    priceCents: i.pack_price_cents,
    packQty: i.pack_qty,
    packUnit: i.pack_unit,
    gramsPerMl: n?.gramsPerMl ?? null,
    gramsPerPiece: n?.gramsPerPiece ?? null,
  };
}

/**
 * Loads a company's prices, allergens, nutrition and recipes into the shape
 * the costing rules use. A group stands for its usual (default) ingredient.
 */
export async function loadPriceBook(scope: CompanyScope): Promise<KitchenBook> {
  const ingredients = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "pack_price_cents", "pack_qty", "pack_unit", "allergens", "may_contain", "diet", "nutrition", "yield_percent"])
    .execute();
  const groups = await scope.selectFrom("ingredient_groups").select(["id", "name", "default_ingredient_id"]).execute();
  const recipes = await scope
    .selectFrom("recipes")
    .select(["id", "name", "servings", "yield_qty", "yield_unit", "prep_ingredient_id"])
    .execute();
  const names = new Map<string, string>([...ingredients, ...groups, ...recipes].map((x) => [x.id, x.name]));
  const allergens = new Map<string, AllergenInfo>();
  const nutrition = new Map<string, Nutrition>();
  for (const i of ingredients) {
    const a = allergenInfoOf(i);
    if (a) allergens.set(i.id, a);
    if (i.nutrition) nutrition.set(i.id, JSON.parse(i.nutrition));
  }
  const lines = await scope.selectFrom("recipe_lines").selectAll().orderBy("position").execute();

  const packs = new Map<string, Pack>();
  for (const i of ingredients) {
    const p = packOfRow(i);
    if (p) packs.set(i.id, p);
  }
  for (const g of groups) {
    if (!g.default_ingredient_id) continue;
    const p = packs.get(g.default_ingredient_id);
    if (p) packs.set(g.id, p);
    const a = allergens.get(g.default_ingredient_id);
    if (a) allergens.set(g.id, a);
    const n = nutrition.get(g.default_ingredient_id);
    if (n) nutrition.set(g.id, n);
  }
  // The usual yield of an ingredient; a group has its usual ingredient's. A line's own yield wins over it.
  const usualYield = new Map<string, number>();
  for (const i of ingredients) if (i.yield_percent != null) usualYield.set(i.id, i.yield_percent);
  for (const g of groups) {
    const y = g.default_ingredient_id ? usualYield.get(g.default_ingredient_id) : undefined;
    if (y != null) usualYield.set(g.id, y);
  }
  const byRecipe = new Map<string, RecipeLine[]>();
  for (const l of lines) {
    const line: RecipeLine = l.sub_recipe_id
      ? l.unit === SERVING
        ? { kind: "recipe", recipeId: l.sub_recipe_id, servings: l.qty }
        : { kind: "recipe", recipeId: l.sub_recipe_id, servings: 0, amount: { qty: l.qty, unit: l.unit } }
      : {
          kind: "ingredient",
          ref: (l.ingredient_id ?? l.group_id)!,
          qty: l.qty,
          unit: l.unit,
          yieldPercent: l.yield_percent ?? usualYield.get((l.ingredient_id ?? l.group_id)!) ?? null,
        };
    byRecipe.set(l.recipe_id, [...(byRecipe.get(l.recipe_id) ?? []), line]);
  }
  const recipeMap = new Map<string, Recipe>(
    recipes.map((r) => [
      r.id,
      {
        id: r.id,
        servings: r.servings,
        yield: r.yield_qty != null && r.yield_unit ? { qty: r.yield_qty, unit: r.yield_unit } : null,
        lines: byRecipe.get(r.id) ?? [],
      },
    ]),
  );
  const prepOf = new Map<string, string>();
  const madeBy = new Map<string, string>();
  for (const r of recipes) {
    if (!r.prep_ingredient_id) continue;
    prepOf.set(r.id, r.prep_ingredient_id);
    madeBy.set(r.prep_ingredient_id, r.id);
  }
  const book: KitchenBook = {
    pack: (ref) => packs.get(ref) ?? prepPack(ref),
    recipe: (id) => recipeMap.get(id) ?? null,
    allergens: (ref) => allergens.get(ref) ?? null,
    nutrition: (ref) => nutrition.get(ref) ?? null,
    name: (ref) => names.get(ref) ?? "",
    prepOf: (recipeId) => prepOf.get(recipeId) ?? null,
    usualYield: (ref) => usualYield.get(ref) ?? null,
  };
  /**
   * What the kitchen makes itself is worth what its recipe costs: the whole batch is the "pack".
   * Null while the recipe doesn't say how much it makes or a line of it can't be costed, so stock
   * shows it as without a price instead of too cheap.
   */
  function prepPack(ref: string): Pack | null {
    const recipe = recipeMap.get(madeBy.get(ref) ?? "");
    if (!recipe?.yield || !(recipe.yield.qty > 0)) return null;
    const t = recipeTotals(book, recipe);
    const pack =
      t.incompleteLines || !t.totalCents ? null : { priceCents: t.totalCents, packQty: recipe.yield.qty, packUnit: recipe.yield.unit };
    if (pack) packs.set(ref, pack);
    return pack;
  }
  return book;
}
