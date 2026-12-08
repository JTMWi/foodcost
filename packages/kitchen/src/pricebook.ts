import type { CompanyScope } from "@foodcost/db";
import type { Pack, PriceBook, Recipe, RecipeLine } from "@foodcost/costing";

/** Loads a company's prices and recipes into the shape the costing rules use. */
export async function loadPriceBook(scope: CompanyScope): Promise<PriceBook> {
  const ingredients = await scope.selectFrom("ingredients").select(["id", "pack_price_cents", "pack_qty", "pack_unit"]).execute();
  const groups = await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute();
  const recipes = await scope.selectFrom("recipes").select(["id", "servings"]).execute();
  const lines = await scope.selectFrom("recipe_lines").selectAll().orderBy("position").execute();

  const packs = new Map<string, Pack>();
  for (const i of ingredients) {
    if (i.pack_price_cents != null && i.pack_qty != null && i.pack_unit) packs.set(i.id, { priceCents: i.pack_price_cents, packQty: i.pack_qty, packUnit: i.pack_unit });
  }
  for (const g of groups) {
    const p = g.default_ingredient_id ? packs.get(g.default_ingredient_id) : undefined;
    if (p) packs.set(g.id, p);
  }
  const byRecipe = new Map<string, RecipeLine[]>();
  for (const l of lines) {
    const line: RecipeLine = l.sub_recipe_id
      ? { kind: "recipe", recipeId: l.sub_recipe_id, servings: l.qty }
      : { kind: "ingredient", ref: (l.ingredient_id ?? l.group_id)!, qty: l.qty, unit: l.unit, yieldPercent: l.yield_percent };
    byRecipe.set(l.recipe_id, [...(byRecipe.get(l.recipe_id) ?? []), line]);
  }
  const recipeMap = new Map<string, Recipe>(recipes.map((r) => [r.id, { id: r.id, servings: r.servings, lines: byRecipe.get(r.id) ?? [] }]));
  return { pack: (ref) => packs.get(ref) ?? null, recipe: (id) => recipeMap.get(id) ?? null };
}
