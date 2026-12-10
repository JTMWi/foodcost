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
  /** Null when no ingredient in it has nutrition data. */
  nutrition: {
    values: Partial<Record<Nutrient, number>>;
    /** Some ingredient with data doesn't give this one, so the value is too low. */
    partial: Nutrient[];
    missing: { name: string; why: NutritionMissing }[];
    grams: number;
  } | null;
}

function view(book: KitchenBook, a: AllergenSummary, n: NutritionTotals, divide: number): LabelView {
  const values: Partial<Record<Nutrient, number>> = {};
  for (const k of NUTRIENTS) if (n.total[k] != null) values[k] = n.total[k]! / divide;
  return {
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
          missing: n.missing.map((m) => ({
            name: [m.via ? book.name(m.via) : "", book.name(m.ref)].filter(Boolean).join(": "),
            why: m.why,
          })),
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
