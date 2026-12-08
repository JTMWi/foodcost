import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  ALLERGENS, cleanAllergenInfo, cleanNutrition, DIETS, NUTRIENTS, partsAllergens, recipeAllergens, recipeNutrition,
  type AllergenInfo, type Nutrition, type Recipe, type RecipeLine,
} from "../src/index.ts";

/**
 * Characterisation: allergens and nutrition must match the current app's
 * legacy/public/allergen-calc.js and nutrition-calc.js on generated data.
 */
const require = createRequire(import.meta.url);
const ALG = require("../../../legacy/public/allergen-calc.js");
const NU = require("../../../legacy/public/nutrition-calc.js");
const C = require("../../../legacy/public/cost-calc.js");

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const UNITS = ["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "cup", "each", "pinch"];
const SHORT: Record<string, string> = { energyKcal: "kcal", fat: "fat", saturates: "sat", carbohydrate: "carb", sugars: "sugar", fibre: "fiber", protein: "protein", salt: "salt" };

function world(seed: number) {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const some = <T>(xs: readonly T[], p: number) => xs.filter(() => r() < p);
  const ingredients = Array.from({ length: 10 }, (_, i) => {
    const allergens: AllergenInfo | null = r() < 0.8 ? { contains: some(ALLERGENS, 0.15), mayContain: some(ALLERGENS, 0.1), diet: r() < 0.3 ? ["vegetarian", "vegan"] : r() < 0.6 ? ["vegetarian"] : [] } : null;
    let nutrition: Nutrition | null = null;
    if (r() < 0.8) {
      nutrition = {};
      for (const k of NUTRIENTS) if (r() < 0.85) nutrition[k] = Math.round(r() * 300) / 10;
      if (r() < 0.5) nutrition.gramsPerMl = Math.round(r() * 20) / 10 + 0.1;
      if (r() < 0.5) nutrition.gramsPerPiece = Math.ceil(r() * 200);
    }
    return { id: `ing${i}`, allergens, nutrition };
  });
  const recipes: Recipe[] = Array.from({ length: 7 }, (_, i) => ({
    id: `rec${i}`,
    servings: Math.ceil(r() * 6),
    lines: Array.from({ length: 1 + Math.floor(r() * 5) }, (): RecipeLine =>
      r() < 0.2
        ? { kind: "recipe", recipeId: r() < 0.1 ? "missing" : `rec${Math.floor(r() * 7)}`, servings: Math.ceil(r() * 3) }
        : { kind: "ingredient", ref: `ing${Math.floor(r() * 10)}`, qty: Math.round(r() * 5000) / 10 + 0.1, unit: pick(UNITS) }),
  }));
  const byId = new Map(ingredients.map((g) => [g.id, g]));
  const book = {
    allergens: (ref: string) => byId.get(ref)?.allergens ?? null,
    nutrition: (ref: string) => byId.get(ref)?.nutrition ?? null,
    recipe: (id: string) => recipes.find((x) => x.id === id) ?? null,
  };
  const legacyItems = (rec: Recipe) => rec.lines.map((l) => (l.kind === "recipe" ? { t: "r", rid: l.recipeId, n: l.recipeId, q: String(l.servings) } : { n: l.ref, q: String(l.qty), u: l.unit }));
  const legacyRecipe = (id: string) => {
    const rec = recipes.find((x) => x.id === id);
    return rec ? { name: id, servings: String(rec.servings), items: legacyItems(rec) } : null;
  };
  const legacyAllergen = (name: string) => {
    const a = byId.get(name)?.allergens;
    return a ? { al: a.contains, am: a.mayContain, dt: a.diet } : null;
  };
  const legacyNutrition = (name: string) => {
    const n = byId.get(name)?.nutrition;
    if (!n) return null;
    const o: Record<string, number> = {};
    for (const k of NUTRIENTS) if (n[k] != null) o[SHORT[k]!] = n[k]!;
    if (n.gramsPerMl) o.gml = n.gramsPerMl;
    if (n.gramsPerPiece) o.ge = n.gramsPerPiece;
    return o;
  };
  return { book, recipes, legacyItems, legacyRecipe, legacyAllergen, legacyNutrition, r };
}

const near = (a: number | undefined, b: number | undefined) => (a == null ? b == null : b != null && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)));

describe("allergens and nutrition match the current app", () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`world ${seed}`, () => {
      const w = world(seed);
      for (const rec of w.recipes) {
        const ours = recipeAllergens(w.book, rec.id);
        const theirs = ALG.recipe(w.legacyItems(rec), w.legacyAllergen, w.legacyRecipe, [rec.id]);
        expect(ours.contains, rec.id).toEqual(theirs.contains);
        expect(ours.mayContain, rec.id).toEqual(theirs.may);
        expect(ours.unknown.sort(), rec.id).toEqual([...theirs.unknown].sort());
        expect(ours.diet, rec.id).toEqual(theirs.diet);

        const n = recipeNutrition(w.book, rec.id);
        const t = NU.recipe(w.legacyItems(rec), w.legacyNutrition, C.U, 1, w.legacyRecipe, [rec.id]);
        for (const k of NUTRIENTS) expect(near(n.total[k], t.total[SHORT[k]!]), `${rec.id} ${k}`).toBe(true);
        expect(n.partial.map((k) => SHORT[k]).sort(), rec.id).toEqual(Object.keys(t.partial).sort());
        expect([n.lines, n.used, n.missing.length], rec.id).toEqual([t.lines, t.used, t.missing.length]);
        expect(near(n.grams, t.grams), `${rec.id} grams`).toBe(true);
      }
      const parts = [{ recipeId: "rec1" }, { ref: "ing3" }, { ref: "ing7" }];
      const ours = partsAllergens(w.book, parts);
      const theirs = ALG.menu([{ t: "r", rid: "rec1" }, { t: "i", n: "ing3" }, { t: "i", n: "ing7" }], w.legacyAllergen, w.legacyRecipe);
      expect([ours.contains, ours.mayContain, ours.diet]).toEqual([theirs.contains, theirs.may, theirs.diet]);
    });
  }

  it("checks what a person enters", () => {
    expect(cleanAllergenInfo(null)).toEqual({ info: null });
    expect(cleanAllergenInfo({ contains: ["milk", "eggs"], mayContain: ["milk", "nuts"], diet: ["vegan"] }))
      .toEqual({ info: { contains: ["eggs", "milk"], mayContain: ["nuts"], diet: [...DIETS] } });
    expect(cleanAllergenInfo({ contains: ["shellfish"] })).toMatchObject({ field: "allergens.contains" });
    expect(cleanNutrition({ fat: 10, saturates: 12 })).toMatchObject({ field: "nutrition.saturates" });
    expect(cleanNutrition({ energyKcal: 1200 })).toMatchObject({ field: "nutrition.energyKcal" });
    expect(cleanNutrition({ gramsPerMl: 1 })).toEqual({ nutrition: null });
    expect(cleanNutrition({ energyKcal: 52, salt: 0.01, source: { name: "Apple", database: "usda", id: "1" } }))
      .toEqual({ nutrition: { energyKcal: 52, salt: 0.01, source: { name: "Apple", database: "usda", id: "1" } } });
  });
});
