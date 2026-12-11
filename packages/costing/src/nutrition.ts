import { emptySubLine, subServings, type Recipe } from "./cost.ts";
import type { Part } from "./allergens.ts";
import { isUnit, UNITS } from "./units.ts";

/**
 * Nutrition, per 100 g of an ingredient. Volumes need grams per ml and pieces
 * need grams per piece to be turned into grams. Ported from
 * legacy/public/nutrition-calc.js and checked against it.
 */
export const NUTRIENTS = ["energyKcal", "fat", "saturates", "carbohydrate", "sugars", "fibre", "protein", "salt"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
export const NUTRIENT_LABELS: Record<Nutrient, { label: string; unit: "kcal" | "g"; decimals: number }> = {
  energyKcal: { label: "Energy", unit: "kcal", decimals: 0 },
  fat: { label: "Fat", unit: "g", decimals: 1 },
  saturates: { label: "of which saturates", unit: "g", decimals: 1 },
  carbohydrate: { label: "Carbohydrate", unit: "g", decimals: 1 },
  sugars: { label: "of which sugars", unit: "g", decimals: 1 },
  fibre: { label: "Fibre", unit: "g", decimals: 1 },
  protein: { label: "Protein", unit: "g", decimals: 1 },
  salt: { label: "Salt", unit: "g", decimals: 2 },
};

export type Nutrition = Partial<Record<Nutrient, number>> & {
  gramsPerMl?: number;
  gramsPerPiece?: number;
  source?: { name: string; database: string; id: string } | null;
};

export type NutritionMissing = "data" | "unit" | "density" | "piece" | "recipe_missing";

export interface NutritionTotals {
  total: Partial<Record<Nutrient, number>>;
  /** Nutrients that some ingredient with data doesn't give, so the total is too low. */
  partial: Nutrient[];
  missing: { ref: string; why: NutritionMissing; via?: string }[];
  lines: number;
  used: number;
  grams: number;
}

export interface NutritionBook {
  nutrition(ref: string): Nutrition | null;
  recipe(id: string): Recipe | null;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const hasNutrition = (n: Nutrition | null | undefined): n is Nutrition => !!n && NUTRIENTS.some((k) => num(n[k]));

export function gramsOf(qty: number, unit: string, n: Nutrition | null): { g: number } | { why: "unit" | "density" | "piece" } {
  if (!isUnit(unit) || !(qty >= 0)) return { why: "unit" };
  const u = UNITS[unit];
  if (u.kind === "weight") return { g: qty * u.factor };
  if (u.kind === "volume") return n?.gramsPerMl && n.gramsPerMl > 0 ? { g: qty * u.factor * n.gramsPerMl } : { why: "density" };
  return n?.gramsPerPiece && n.gramsPerPiece > 0 ? { g: qty * n.gramsPerPiece } : { why: "piece" };
}

interface Acc {
  total: Partial<Record<Nutrient, number>>;
  partial: Set<Nutrient>;
  missing: NutritionTotals["missing"];
  lines: number;
  used: number;
  grams: number;
}
const blank = (): Acc => ({ total: {}, partial: new Set(), missing: [], lines: 0, used: 0, grams: 0 });
const done = (a: Acc): NutritionTotals => ({ ...a, partial: NUTRIENTS.filter((k) => a.partial.has(k)) });

function addLine(acc: Acc, book: NutritionBook, ref: string, qty: number, unit: string) {
  acc.lines++;
  const n = book.nutrition(ref);
  if (!hasNutrition(n)) {
    acc.missing.push({ ref, why: "data" });
    return;
  }
  const g = gramsOf(qty, unit.toLowerCase(), n);
  if ("why" in g) {
    acc.missing.push({ ref, why: g.why });
    return;
  }
  acc.used++;
  acc.grams += g.g;
  for (const k of NUTRIENTS) {
    const v = n[k];
    if (!num(v)) acc.partial.add(k);
    else acc.total[k] = (acc.total[k] ?? 0) + (v * g.g) / 100;
  }
}

function addSub(acc: Acc, sub: NutritionTotals, recipeId: string, scale: number, withGrams: boolean) {
  if (sub.missing.length && !sub.used) {
    acc.missing.push({ ref: recipeId, why: "data" });
    return;
  }
  for (const m of sub.missing) acc.missing.push({ ...m, via: m.via ?? recipeId });
  acc.used++;
  if (withGrams) acc.grams += sub.grams * scale;
  for (const k of NUTRIENTS) {
    if (sub.partial.includes(k)) acc.partial.add(k);
    const v = sub.total[k];
    if (v != null) acc.total[k] = (acc.total[k] ?? 0) + v * scale;
  }
}

/** Totals for the whole recipe times `factor`. Divide by servings for one serving. */
export function recipeNutrition(book: NutritionBook, recipeId: string, factor = 1, path: string[] = []): NutritionTotals {
  const acc = blank();
  const recipe = book.recipe(recipeId);
  if (!recipe) return { ...done(acc), missing: [{ ref: recipeId, why: "recipe_missing" }], lines: 1 };
  const f = factor > 0 ? factor : 1;
  const here = [...path, recipeId];
  for (const line of recipe.lines) {
    if (line.kind === "recipe") {
      if (emptySubLine(line)) continue;
      acc.lines++;
      const r = !here.includes(line.recipeId) ? book.recipe(line.recipeId) : null;
      if (!r) {
        acc.missing.push({ ref: line.recipeId, why: "recipe_missing" });
        continue;
      }
      const taken = subServings(book, line);
      if (taken.problem || !(taken.servings > 0)) {
        // By amount, of a recipe that doesn't say how much it makes (or in another kind of unit).
        acc.missing.push({ ref: line.recipeId, why: "recipe_missing" });
        continue;
      }
      const sub = recipeNutrition(book, line.recipeId, (taken.servings * f) / (r.servings || 1), here);
      addSub(acc, sub, line.recipeId, 1, true);
      continue;
    }
    if (!(line.qty > 0) || !line.ref.trim()) continue;
    addLine(acc, book, line.ref, line.qty * f, line.unit);
  }
  return done(acc);
}

/** Totals for one portion of a dish made of `parts` (recipe parts are servings of the recipe). */
export function partsNutrition(book: NutritionBook, parts: (Part & { qty: number; unit?: string })[]): NutritionTotals {
  const acc = blank();
  for (const p of parts) {
    if (!(p.qty > 0)) continue;
    if ("recipeId" in p) {
      const r = book.recipe(p.recipeId);
      if (!r) continue;
      acc.lines++;
      addSub(acc, recipeNutrition(book, p.recipeId, 1), p.recipeId, p.qty / (r.servings || 1), true);
    } else if (p.ref.trim()) addLine(acc, book, p.ref, p.qty, p.unit ?? "");
  }
  return done(acc);
}

/** Checks what a person entered; null when nothing was filled in. */
export function cleanNutrition(input: unknown): { nutrition: Nutrition | null } | { error: string; field: string } {
  if (input == null) return { nutrition: null };
  if (typeof input !== "object" || Array.isArray(input)) return { error: "Nutrition is a list of numbers per 100 g.", field: "nutrition" };
  const o = input as Record<string, unknown>;
  const out: Nutrition = {};
  for (const k of [...NUTRIENTS, "gramsPerMl", "gramsPerPiece"] as const) {
    const v = o[k];
    if (v == null || v === "") continue;
    const field = `nutrition.${k}`;
    if (!num(v) || v < 0) return { error: "Enter a number of 0 or more.", field };
    const max = k === "gramsPerMl" ? 25 : k === "energyKcal" ? 1000 : k === "gramsPerPiece" ? 100_000 : 100;
    if (v > max) return { error: `That is more than ${max}${k === "energyKcal" ? " kcal" : " g"}; check the number.`, field };
    if ((k === "gramsPerMl" || k === "gramsPerPiece") && v === 0) return { error: "Enter a number above 0.", field };
    out[k] = v;
  }
  // What the thing weighs is kept on its own too: costing uses it (spoons or pieces of something bought by the kilo).
  const weighs = out.gramsPerMl != null || out.gramsPerPiece != null;
  if (!hasNutrition(out) && !weighs) return { nutrition: null };
  if (out.saturates != null && out.fat != null && out.saturates > out.fat + 0.05)
    return { error: "Saturates can't be more than fat.", field: "nutrition.saturates" };
  if (out.sugars != null && out.carbohydrate != null && out.sugars > out.carbohydrate + 0.05)
    return { error: "Sugars can't be more than carbohydrate.", field: "nutrition.sugars" };
  const s = o.source as Record<string, unknown> | null | undefined;
  if (s && typeof s === "object")
    out.source = {
      name: String(s.name ?? "").slice(0, 200),
      database: String(s.database ?? "").slice(0, 40),
      id: String(s.id ?? "").slice(0, 60),
    };
  return { nutrition: out };
}
