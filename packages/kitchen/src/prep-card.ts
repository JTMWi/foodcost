import type { CompanyScope } from "@foodcost/db";
import { convertQty, type Allergen } from "@foodcost/costing";
import { imagesOfRecipeRow } from "./images.ts";
import { getRecipe } from "./recipes.ts";

/**
 * A recipe as a kitchen screen shows it inside a task (ADR 0029, amendment "the recipe in a task"): what to take, how much of it
 * for the batch being made, the steps with their times, the allergens and a picture. Never a cost, a price, a supplier or a yield
 * percentage: a test lists the keys, so a screen can't leak one (ADR 0013).
 */
export interface PrepLine {
  name: string;
  /** For the batch, not for the recipe as written. */
  qty: number;
  unit: string;
  note: string | null;
  /** Set when the line is itself a recipe: the screen can open it, for `servings` of it when that could be worked out. */
  recipeId: string | null;
  servings: number | null;
  /** Only while the allergen display is switched on (ADR 0028). */
  allergens: { status: "contains" | "traces" | "none" | "unchecked"; contains: Allergen[]; mayContain: Allergen[] } | null;
}
export interface PrepStep {
  /** Counted from 1. */
  n: number;
  text: string;
  handsOnMin: number | null;
  restMin: number | null;
  imageId: string | null;
}
export interface PrepCard {
  id: string;
  name: string;
  /** The servings the amounts are for. */
  servings: number;
  /** The servings the recipe is written for. */
  writtenFor: number;
  /** How much the batch makes, when the recipe says how much it makes. */
  makes: { qty: number; unit: string } | null;
  lines: PrepLine[];
  steps: PrepStep[];
  photo: string | null;
  allergens: { contains: Allergen[]; mayContain: Allergen[]; notChecked: number };
}

const MAX_SERVINGS = 1_000_000;
/** Three decimals are more than a kitchen scale reads, and keep 0.1 + 0.2 from showing as 0.30000000000000004. */
const tidy = (n: number) => Math.round(n * 1000) / 1000;

/** The card of one recipe for `servings` of it (left out or not a sensible number: as the recipe is written). */
export async function prepCard(scope: CompanyScope, recipeId: string, servings?: number | null): Promise<PrepCard | null> {
  const view = await getRecipe(scope, recipeId, { withCosts: false });
  if (!view) return null;
  const writtenFor = view.servings > 0 ? view.servings : 1;
  const batch = typeof servings === "number" && Number.isFinite(servings) && servings > 0 ? Math.min(servings, MAX_SERVINGS) : writtenFor;
  const factor = batch / writtenFor;
  const subIds = view.lines.flatMap((l) => (l.subRecipeId ? [l.subRecipeId] : []));
  const subs = subIds.length
    ? await scope.selectFrom("recipes").select(["id", "servings", "yield_qty", "yield_unit"]).where("id", "in", subIds).execute()
    : [];
  /** How many servings of a recipe an amount of it is; null when the recipe does not say how much it makes in such a unit. */
  const servingsOf = (subId: string, qty: number, unit: string): number | null => {
    if (unit === "serving") return qty;
    const sub = subs.find((s) => s.id === subId);
    if (!sub || sub.yield_qty == null || !sub.yield_unit || !(sub.yield_qty > 0)) return null;
    const inYieldUnit = convertQty(qty, unit, sub.yield_unit);
    return inYieldUnit == null ? null : (inYieldUnit / sub.yield_qty) * sub.servings;
  };
  return {
    id: view.id,
    name: view.name,
    servings: tidy(batch),
    writtenFor,
    makes: view.yield ? { qty: tidy(view.yield.qty * factor), unit: view.yield.unit } : null,
    lines: view.lines.map((l) => {
      const qty = l.qty * factor;
      const sub = l.subRecipeId ? servingsOf(l.subRecipeId, qty, l.unit) : null;
      return {
        name: l.name,
        qty: tidy(qty),
        unit: l.unit,
        note: l.note,
        recipeId: l.subRecipeId,
        servings: sub == null ? null : tidy(sub),
        allergens: l.allergens ? { status: l.allergens.status, contains: l.allergens.contains, mayContain: l.allergens.mayContain } : null,
      };
    }),
    steps: view.steps.map((s, i) => ({
      n: i + 1,
      text: s.text,
      handsOnMin: s.handsOnMin ?? null,
      restMin: s.restMin ?? null,
      imageId: s.imageId ?? null,
    })),
    photo: view.photos[0] ?? null,
    allergens: {
      contains: view.labels.allergens.contains,
      mayContain: view.labels.allergens.mayContain,
      notChecked: view.labels.allergens.notChecked.length,
    },
  };
}

/**
 * Every recipe reachable from one (itself, the recipes its lines take, theirs, and so on) and every picture those recipes show.
 * What a screen may open for a task is this and nothing else. Stops at 200 recipes: a kitchen's deepest recipe is far from it.
 */
export async function recipeTree(scope: CompanyScope, rootId: string): Promise<{ recipes: Set<string>; images: Set<string> }> {
  const recipes = new Set<string>();
  const images = new Set<string>();
  let next = [rootId];
  while (next.length && recipes.size < 200) {
    const rows = await scope.selectFrom("recipes").select(["id", "photos", "steps"]).where("id", "in", next).execute();
    for (const r of rows) {
      recipes.add(r.id);
      for (const id of imagesOfRecipeRow(r)) images.add(id);
    }
    if (!rows.length) break;
    const lines = await scope
      .selectFrom("recipe_lines")
      .select(["sub_recipe_id"])
      .where(
        "recipe_id",
        "in",
        rows.map((r) => r.id),
      )
      .where("sub_recipe_id", "is not", null)
      .execute();
    next = [...new Set(lines.map((l) => l.sub_recipe_id!))].filter((id) => !recipes.has(id));
  }
  return { recipes, images };
}
