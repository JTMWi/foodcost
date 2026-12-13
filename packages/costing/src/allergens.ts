import type { Recipe } from "./cost.ts";

/**
 * The 14 allergens EU food law (Regulation 1169/2011, Annex II) requires to be
 * declared, plus two dietary tags. Ported from legacy/public/allergen-calc.js
 * and checked against recorded results (test/labels.test.ts).
 *
 * An ingredient whose allergens were never reviewed is unknown, and unknown is
 * never reported as free of anything.
 */
export const ALLERGENS = [
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "peanuts",
  "soy",
  "milk",
  "nuts",
  "celery",
  "mustard",
  "sesame",
  "sulphites",
  "lupin",
  "molluscs",
] as const;
export type Allergen = (typeof ALLERGENS)[number];
export const ALLERGEN_NAMES: Record<Allergen, string> = {
  gluten: "Cereals containing gluten",
  crustaceans: "Crustaceans",
  eggs: "Eggs",
  fish: "Fish",
  peanuts: "Peanuts",
  soy: "Soybeans",
  milk: "Milk",
  nuts: "Tree nuts",
  celery: "Celery",
  mustard: "Mustard",
  sesame: "Sesame",
  sulphites: "Sulphur dioxide and sulphites",
  lupin: "Lupin",
  molluscs: "Molluscs",
};
export const DIETS = ["vegetarian", "vegan"] as const;
export type Diet = (typeof DIETS)[number];

/** What one ingredient contains, as reviewed by a person. */
export interface AllergenInfo {
  contains: Allergen[];
  mayContain: Allergen[];
  diet: Diet[];
}

export interface AllergenSummary {
  contains: Allergen[];
  /** "May contain" (traces), left out where it is contained anyway. */
  mayContain: Allergen[];
  /** Ingredient or group refs never reviewed, and recipe ids that could not be followed. */
  unknown: string[];
  /** true: every ingredient is tagged so; false: at least one is not; null: can't tell (something unknown, or nothing in it). */
  diet: Record<Diet, boolean | null>;
}

export interface AllergenBook {
  /** null when the ingredient (or a group's usual ingredient) was never reviewed. */
  allergens(ref: string): AllergenInfo | null;
  recipe(id: string): Recipe | null;
}

/** A dish's part: a recipe (any amount) or an ingredient ref. */
export type Part = { recipeId: string } | { ref: string };

interface Acc {
  /** Every ingredient or group ref that was reviewed, with what it says (for `allergenBreakdown`). */
  checked: Map<string, AllergenInfo>;
  contains: Set<Allergen>;
  may: Set<Allergen>;
  unknown: Set<string>;
  lines: number;
  not: Record<Diet, boolean>;
}
const blank = (): Acc => ({
  checked: new Map(),
  contains: new Set(),
  may: new Set(),
  unknown: new Set(),
  lines: 0,
  not: { vegetarian: false, vegan: false },
});

function addIngredient(acc: Acc, book: AllergenBook, ref: string) {
  acc.lines++;
  const a = book.allergens(ref);
  if (!a) {
    acc.unknown.add(ref);
    return;
  }
  acc.checked.set(ref, a);
  for (const k of a.contains) acc.contains.add(k);
  for (const k of a.mayContain) acc.may.add(k);
  const vegan = a.diet.includes("vegan");
  if (!(vegan || a.diet.includes("vegetarian"))) acc.not.vegetarian = true;
  if (!vegan) acc.not.vegan = true;
}

function walk(acc: Acc, book: AllergenBook, recipe: Recipe, path: string[]) {
  for (const line of recipe.lines) {
    if (line.kind === "recipe") {
      const sub = line.recipeId && !path.includes(line.recipeId) ? book.recipe(line.recipeId) : null;
      if (!sub) {
        acc.unknown.add(line.recipeId);
        acc.lines++;
        continue;
      }
      walk(acc, book, sub, [...path, line.recipeId]);
    } else if (line.ref.trim()) addIngredient(acc, book, line.ref);
  }
}

function finish(acc: Acc): AllergenSummary {
  const unknown = [...acc.unknown];
  const tell = (d: Diet) => (acc.not[d] ? false : acc.lines === 0 || unknown.length ? null : true);
  return {
    contains: ALLERGENS.filter((k) => acc.contains.has(k)),
    mayContain: ALLERGENS.filter((k) => acc.may.has(k) && !acc.contains.has(k)),
    unknown,
    diet: { vegetarian: tell("vegetarian"), vegan: tell("vegan") },
  };
}

export function recipeAllergens(book: AllergenBook, recipeId: string): AllergenSummary {
  const acc = blank();
  const r = book.recipe(recipeId);
  if (!r) {
    acc.unknown.add(recipeId);
    acc.lines++;
  } else walk(acc, book, r, [recipeId]);
  return finish(acc);
}

/** Which ingredients bring each allergen into a recipe or dish, and which were checked and have none. Refs, not names. */
export interface AllergenBreakdown {
  contains: { allergen: Allergen; refs: string[] }[];
  mayContain: { allergen: Allergen; refs: string[] }[];
  /** Reviewed, and nothing in the list of 14 (not even traces). Never filled from a database's empty field: a person saved it. */
  none: string[];
  /** Never reviewed, or a recipe that could not be followed. */
  unknown: string[];
}

function breakdownOf(acc: Acc): AllergenBreakdown {
  const from = (pick: (a: AllergenInfo) => Allergen[], skip?: Set<Allergen>) =>
    ALLERGENS.filter((k) => !skip?.has(k)).flatMap((allergen) => {
      const refs = [...acc.checked].filter(([, a]) => pick(a).includes(allergen)).map(([ref]) => ref);
      return refs.length ? [{ allergen, refs }] : [];
    });
  return {
    contains: from((a) => a.contains),
    mayContain: from((a) => a.mayContain, acc.contains),
    none: [...acc.checked].filter(([, a]) => !a.contains.length && !a.mayContain.length).map(([ref]) => ref),
    unknown: [...acc.unknown],
  };
}

export function recipeBreakdown(book: AllergenBook, recipeId: string): AllergenBreakdown {
  const acc = blank();
  const r = book.recipe(recipeId);
  if (!r) acc.unknown.add(recipeId);
  else walk(acc, book, r, [recipeId]);
  return breakdownOf(acc);
}

export function partsBreakdown(book: AllergenBook, parts: Part[]): AllergenBreakdown {
  const acc = blank();
  for (const p of parts) {
    if ("recipeId" in p) {
      const r = book.recipe(p.recipeId);
      if (!r) acc.unknown.add(p.recipeId);
      else walk(acc, book, r, [p.recipeId]);
    } else if (p.ref.trim()) addIngredient(acc, book, p.ref);
  }
  return breakdownOf(acc);
}

export function partsAllergens(book: AllergenBook, parts: Part[]): AllergenSummary {
  const acc = blank();
  for (const p of parts) {
    if ("recipeId" in p) {
      const r = book.recipe(p.recipeId);
      if (!r) {
        acc.unknown.add(p.recipeId);
        acc.lines++;
      } else walk(acc, book, r, [p.recipeId]);
    } else if (p.ref.trim()) addIngredient(acc, book, p.ref);
  }
  return finish(acc);
}

/**
 * Checks what a person entered. null means "not reviewed". Unknown keys are
 * refused, may-contain drops what is contained, and vegan implies vegetarian.
 */
export function cleanAllergenInfo(input: unknown): { info: AllergenInfo | null } | { error: string; field: string } {
  if (input === null) return { info: null };
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { error: "Allergens are a list per kind, or empty when not checked yet.", field: "allergens" };
  const o = input as Record<string, unknown>;
  const pick = <K extends string>(field: string, keys: readonly K[]): K[] | { error: string; field: string } => {
    const v = o[field] ?? [];
    if (!Array.isArray(v)) return { error: "Choose from the list.", field: `allergens.${field}` };
    for (const x of v) if (!keys.includes(x as K)) return { error: `"${String(x)}" is not on the list.`, field: `allergens.${field}` };
    return keys.filter((k) => v.includes(k));
  };
  const contains = pick("contains", ALLERGENS);
  if (!Array.isArray(contains)) return contains;
  const may = pick("mayContain", ALLERGENS);
  if (!Array.isArray(may)) return may;
  const diet = pick("diet", DIETS);
  if (!Array.isArray(diet)) return diet;
  return {
    info: {
      contains,
      mayContain: may.filter((k) => !contains.includes(k)),
      diet: diet.includes("vegan") ? ["vegetarian", "vegan"] : diet,
    },
  };
}
