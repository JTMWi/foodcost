import type { ChangeContext, CompanyScope } from "@foodcost/db";
import { convertQty } from "@foodcost/costing";
import { createPlan, siteToday } from "./production.ts";
import { siteOf } from "./stock.ts";

/**
 * Making up to par: a recipe a site keeps ready-made (an ingredient row of kind `prep`) with an "order up to" amount (`par_qty`) is below par
 * when what is on the shelves, plus what open plans of that recipe will make, falls short of it (and under the minimum when one is set).
 * The suggestion is one plan for today that brings it back to par, in whole servings. Nothing here moves stock; a plan is only a plan.
 * A recipe that does not say how much it makes cannot be turned into servings and is left out.
 */
export interface ParSuggestion {
  recipeId: string;
  recipeName: string;
  siteId: string;
  day: string;
  servings: number;
  unit: string;
  have: number;
  par: number;
  /** What open plans of this recipe will already make, in the stock's unit. */
  planned: number;
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

export async function suggestPrepPlans(scope: CompanyScope, opts: { siteId?: string | null; now?: number } = {}): Promise<ParSuggestion[]> {
  const site = await siteOf(scope, opts.siteId);
  const items = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .innerJoin("recipes", "recipes.prep_ingredient_id", "stock_items.ingredient_id")
    .select([
      "stock_items.id as item_id",
      "stock_items.unit",
      "stock_items.min_qty",
      "stock_items.par_qty",
      "recipes.id as recipe_id",
      "recipes.name as recipe_name",
      "recipes.servings",
      "recipes.yield_qty",
      "recipes.yield_unit",
    ])
    .where("stock_items.site_id", "=", site.id)
    .where("stock_items.archived_at", "is", null)
    .where("ingredients.kind", "=", "prep")
    .where("stock_items.par_qty", "is not", null)
    .where("recipes.archived_at", "is", null)
    .execute();
  if (!items.length) return [];
  const levels = await scope
    .selectFrom("stock_levels")
    .innerJoin("stock_locations", "stock_locations.id", "stock_levels.location_id")
    .select(["stock_levels.stock_item_id", "stock_levels.qty"])
    .where(
      "stock_levels.stock_item_id",
      "in",
      items.map((i) => i.item_id),
    )
    .where("stock_locations.archived_at", "is", null)
    .execute();
  const plans = await scope
    .selectFrom("production_plans")
    .select(["recipe_id", "servings"])
    .where("site_id", "=", site.id)
    .where("status", "=", "planned")
    .execute();
  const day = siteToday(site, opts.now);
  const out: ParSuggestion[] = [];
  for (const i of items) {
    if (!(i.servings > 0) || !i.yield_qty || !i.yield_unit || i.par_qty == null) continue;
    const batch = convertQty(i.yield_qty, i.yield_unit, i.unit);
    if (batch == null || batch <= 0) continue;
    const perServing = batch / i.servings;
    const have = r4(levels.filter((l) => l.stock_item_id === i.item_id).reduce((t, l) => t + l.qty, 0));
    const planned = r4(plans.filter((p) => p.recipe_id === i.recipe_id).reduce((t, p) => t + p.servings, 0) * perServing);
    // Under the minimum when one is set, otherwise under par; what a plan already makes counts as on the shelf.
    const trigger = i.min_qty ?? i.par_qty;
    if (have + planned >= trigger) continue;
    const servings = Math.ceil((i.par_qty - have - planned) / perServing - 1e-9);
    if (servings < 1) continue;
    out.push({
      recipeId: i.recipe_id,
      recipeName: i.recipe_name,
      siteId: site.id,
      day,
      servings,
      unit: i.unit,
      have,
      par: i.par_qty,
      planned,
    });
  }
  return out.sort((a, b) => a.recipeName.localeCompare(b.recipeName));
}

/** Makes the plans `suggestPrepPlans` would suggest now, one change history batch. Asking again makes none, since the plans count. */
export async function planUpToPar(
  scope: CompanyScope,
  ctx: ChangeContext,
  opts: { siteId?: string | null } = {},
): Promise<ParSuggestion[]> {
  const list = await suggestPrepPlans(scope, { siteId: opts.siteId, now: ctx.now });
  for (const s of list) {
    await createPlan(scope, ctx, { recipeId: s.recipeId, siteId: s.siteId, day: s.day, servings: s.servings, note: "Up to par" });
  }
  return list;
}
