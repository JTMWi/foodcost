import {
  NUTRIENTS,
  partsAllergens,
  partsBreakdown,
  partsNutrition,
  recipeAllergens,
  recipeBreakdown,
  recipeNutrition,
  type Allergen,
  type AllergenBreakdown,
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
    /** Only while the allergen display is switched on (ADR 0028): which ingredients bring each allergen in. */
    detail?: AllergenDetail;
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

/** Which ingredients bring each allergen into a recipe or dish, by name (ADR 0028). */
export interface AllergenDetail {
  contains: { allergen: Allergen; from: string[] }[];
  mayContain: { allergen: Allergen; from: string[] }[];
  /** Checked by a person, and contains none of the 14. */
  none: string[];
  notChecked: string[];
}

function detailOf(book: KitchenBook, b: AllergenBreakdown): AllergenDetail {
  const names = (refs: string[]) => [...new Set(refs.map((r) => book.name(r) || "A missing recipe"))].sort((a, c) => a.localeCompare(c));
  return {
    contains: b.contains.map((x) => ({ allergen: x.allergen, from: names(x.refs) })),
    mayContain: b.mayContain.map((x) => ({ allergen: x.allergen, from: names(x.refs) })),
    none: names(b.none),
    notChecked: names(b.unknown),
  };
}

/** What an ingredient line says about allergens: contains these, only traces, checked and none, or not checked (ADR 0028). */
export type LineAllergens = { status: "contains" | "traces" | "none" | "unchecked"; contains: Allergen[]; mayContain: Allergen[] };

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

function view(book: KitchenBook, a: AllergenSummary, n: NutritionTotals, divide: number, detail?: AllergenBreakdown): LabelView {
  const values: Partial<Record<Nutrient, number>> = {};
  for (const k of NUTRIENTS) if (n.total[k] != null) values[k] = n.total[k]! / divide;
  return {
    incomplete: incompleteOf(book, a.unknown, n.missing),
    allergens: {
      contains: a.contains,
      mayContain: a.mayContain,
      notChecked: a.unknown.map((ref) => book.name(ref) || "A missing recipe"),
      diet: a.diet,
      ...(detail ? { detail: detailOf(book, detail) } : {}),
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
export function recipeLabels(book: KitchenBook, recipeId: string, opts: { detail?: boolean } = {}): LabelView {
  const servings = book.recipe(recipeId)?.servings || 1;
  return view(
    book,
    recipeAllergens(book, recipeId),
    recipeNutrition(book, recipeId),
    servings,
    opts.detail ? recipeBreakdown(book, recipeId) : undefined,
  );
}

/** Per portion of a dish. */
export function dishLabels(
  book: KitchenBook,
  parts: (Part & { qty: number; unit?: string })[],
  opts: { detail?: boolean } = {},
): LabelView {
  return view(book, partsAllergens(book, parts), partsNutrition(book, parts), 1, opts.detail ? partsBreakdown(book, parts) : undefined);
}

/** The allergen mark of one line: an ingredient, a group (its usual ingredient) or a sub-recipe (all it holds). */
export function lineAllergens(book: KitchenBook, line: { ref: string } | { recipeId: string }): LineAllergens {
  if ("recipeId" in line) {
    const s = recipeAllergens(book, line.recipeId);
    return s.unknown.length
      ? { status: "unchecked", contains: s.contains, mayContain: s.mayContain }
      : {
          status: s.contains.length ? "contains" : s.mayContain.length ? "traces" : "none",
          contains: s.contains,
          mayContain: s.mayContain,
        };
  }
  const a = book.allergens(line.ref);
  if (!a) return { status: "unchecked", contains: [], mayContain: [] };
  return {
    status: a.contains.length ? "contains" : a.mayContain.length ? "traces" : "none",
    contains: a.contains,
    mayContain: a.mayContain,
  };
}

/** What a line lacks, for the marks on a recipe's or dish's ingredient list: unchecked allergens, nutrition left out of the numbers. */
export type LineGaps = { allergens: boolean; nutrition: boolean };

/** The gaps of one line: an ingredient (or a group's usual ingredient) by itself, a recipe by anything inside it. */
export function lineGaps(book: KitchenBook, incomplete: LabelView["incomplete"], line: { ref: string } | { recipeId: string }): LineGaps {
  if ("recipeId" in line)
    return {
      allergens: recipeAllergens(book, line.recipeId).unknown.length > 0,
      nutrition: recipeNutrition(book, line.recipeId).missing.length > 0,
    };
  const e = incomplete.find((m) => m.id === line.ref);
  return { allergens: !!e?.allergens, nutrition: !!e?.nutrition };
}
