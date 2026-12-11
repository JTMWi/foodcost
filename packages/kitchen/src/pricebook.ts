import type { CompanyScope } from "@foodcost/db";
import type { AllergenBook, AllergenInfo, Nutrition, NutritionBook, Pack, PriceBook, Recipe, RecipeLine } from "@foodcost/costing";
import { allergenInfoOf } from "./catalog.ts";

/** The unit of a line that takes servings of another recipe; any other unit on such a line is an amount of what it makes. */
export const SERVING = "serving";

export type KitchenBook = PriceBook & AllergenBook & NutritionBook & { name(ref: string): string };

/**
 * Loads a company's prices, allergens, nutrition and recipes into the shape
 * the costing rules use. A group stands for its usual (default) ingredient.
 */
export async function loadPriceBook(scope: CompanyScope): Promise<KitchenBook> {
  const ingredients = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "pack_price_cents", "pack_qty", "pack_unit", "allergens", "may_contain", "diet", "nutrition"])
    .execute();
  const groups = await scope.selectFrom("ingredient_groups").select(["id", "name", "default_ingredient_id"]).execute();
  const recipes = await scope.selectFrom("recipes").select(["id", "name", "servings", "yield_qty", "yield_unit"]).execute();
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
    if (i.pack_price_cents != null && i.pack_qty != null && i.pack_unit)
      packs.set(i.id, {
        priceCents: i.pack_price_cents,
        packQty: i.pack_qty,
        packUnit: i.pack_unit,
        // What the ingredient weighs (entered with its nutrition): lets spoons and pieces be costed from a pack in kilos.
        gramsPerMl: nutrition.get(i.id)?.gramsPerMl ?? null,
        gramsPerPiece: nutrition.get(i.id)?.gramsPerPiece ?? null,
      });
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
  const byRecipe = new Map<string, RecipeLine[]>();
  for (const l of lines) {
    const line: RecipeLine = l.sub_recipe_id
      ? l.unit === SERVING
        ? { kind: "recipe", recipeId: l.sub_recipe_id, servings: l.qty }
        : { kind: "recipe", recipeId: l.sub_recipe_id, servings: 0, amount: { qty: l.qty, unit: l.unit } }
      : { kind: "ingredient", ref: (l.ingredient_id ?? l.group_id)!, qty: l.qty, unit: l.unit, yieldPercent: l.yield_percent };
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
  return {
    pack: (ref) => packs.get(ref) ?? null,
    recipe: (id) => recipeMap.get(id) ?? null,
    allergens: (ref) => allergens.get(ref) ?? null,
    nutrition: (ref) => nutrition.get(ref) ?? null,
    name: (ref) => names.get(ref) ?? "",
  };
}
