import {
  NUTRIENTS,
  partsAllergens,
  partsNutrition,
  recipeAllergens,
  recipeNutrition,
  type Allergen,
  type AllergenSummary,
  type Diet,
  type Nutrient,
  type NutritionMissing,
  type NutritionTotals,
  type Part,
} from "@foodcost/costing";
import type { KitchenBook } from "./pricebook.ts";

/** Allergens and nutrition for one serving or portion, with names instead of ids. Shown to every role. */
export interface LabelView {
  allergens: {
    contains: Allergen[];
    mayContain: Allergen[];
    /** Ingredients nobody has checked yet: the dish can't be called free of anything while there are any. */
    notChecked: string[];
    diet: Record<Diet, boolean | null>;
  };
  /**
   * Every ingredient (or recipe) that is missing something, once, whatever the number of lines that use it:
   * `allergens` when nobody checked it, `nutrition` with the reason its numbers are left out.
   */
  incomplete: { id: string; name: string; recipe: boolean; allergens: boolean; nutrition: NutritionMissing | null }[];
  /** Null when no ingredient in it has nutrition data. */
  nutrition: {
    values: Partial<Record<Nutrient, number>>;
    /** Some ingredient with data doesn't give this one, so the value is too low. */
    partial: Nutrient[];
    grams: number;
  } | null;
}

/** One entry per ingredient, with what is missing for it. */
export function incompleteOf(book: KitchenBook, unchecked: string[], missing: NutritionTotals["missing"]): LabelView["incomplete"] {
  const byId = new Map<string, LabelView["incomplete"][number]>();
  const entry = (id: string) => {
    let e = byId.get(id);
    if (!e)
      byId.set(id, (e = { id, name: book.name(id) || "A missing recipe", recipe: !!book.recipe(id), allergens: false, nutrition: null }));
    return e;
  };
  for (const id of unchecked) entry(id).allergens = true;
  for (const m of missing) {
    const e = entry(m.ref);
    e.nutrition ??= m.why;
  }
  return [...byId.values()];
}

function view(book: KitchenBook, a: AllergenSummary, n: NutritionTotals, divide: number): LabelView {
  const values: Partial<Record<Nutrient, number>> = {};
  for (const k of NUTRIENTS) if (n.total[k] != null) values[k] = n.total[k]! / divide;
  return {
    incomplete: incompleteOf(book, a.unknown, n.missing),
    allergens: {
      contains: a.contains,
      mayContain: a.mayContain,
      notChecked: a.unknown.map((ref) => book.name(ref) || "A missing recipe"),
      diet: a.diet,
    },
    nutrition: n.used
      ? {
          values,
          partial: n.partial,
          grams: n.grams / divide,
        }
      : null,
  };
}

/** Per serving of a recipe. */
export function recipeLabels(book: KitchenBook, recipeId: string): LabelView {
  const servings = book.recipe(recipeId)?.servings || 1;
  return view(book, recipeAllergens(book, recipeId), recipeNutrition(book, recipeId), servings);
}

/** Per portion of a dish. */
export function dishLabels(book: KitchenBook, parts: (Part & { qty: number; unit?: string })[]): LabelView {
  return view(book, partsAllergens(book, parts), partsNutrition(book, parts), 1);
}
