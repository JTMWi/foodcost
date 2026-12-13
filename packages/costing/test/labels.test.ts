import { describe, expect, it } from "vitest";
import {
  ALLERGENS,
  cleanAllergenInfo,
  cleanNutrition,
  DIETS,
  NUTRIENTS,
  partsAllergens,
  recipeAllergens,
  recipeNutrition,
  type AllergenInfo,
  type Nutrition,
  type Recipe,
  type RecipeLine,
} from "../src/index.ts";

/**
 * Regression: allergens and nutrition on generated ingredients and recipes
 * must stay what they were. The recorded results (__snapshots__) were taken
 * while these rules still agreed with the app this one replaced.
 */
function rng(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const UNITS = ["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "cup", "each", "pinch"];

/** Numbers to 12 significant digits, so the last bits of a float never decide a test. */
function steady(v: unknown): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? Number(v.toPrecision(12)) : String(v);
  if (Array.isArray(v)) return v.map(steady);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, steady(x)]));
  return v;
}

function world(seed: number) {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const some = <T>(xs: readonly T[], p: number) => xs.filter(() => r() < p);
  const ingredients = Array.from({ length: 10 }, (_, i) => {
    const allergens: AllergenInfo | null =
      r() < 0.8
        ? {
            contains: some(ALLERGENS, 0.15),
            mayContain: some(ALLERGENS, 0.1),
            diet: r() < 0.3 ? ["vegetarian", "vegan"] : r() < 0.6 ? ["vegetarian"] : [],
          }
        : null;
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
        : { kind: "ingredient", ref: `ing${Math.floor(r() * 10)}`, qty: Math.round(r() * 5000) / 10 + 0.1, unit: pick(UNITS) },
    ),
  }));
  const byId = new Map(ingredients.map((g) => [g.id, g]));
  const book = {
    allergens: (ref: string) => byId.get(ref)?.allergens ?? null,
    nutrition: (ref: string) => byId.get(ref)?.nutrition ?? null,
    recipe: (id: string) => recipes.find((x) => x.id === id) ?? null,
  };
  return { book, recipes };
}

describe("allergens and nutrition on generated recipes", () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`world ${seed}`, () => {
      const w = world(seed);
      const recipes = w.recipes.map((rec) => {
        const a = recipeAllergens(w.book, rec.id);
        const n = recipeNutrition(w.book, rec.id);
        return {
          id: rec.id,
          allergens: { contains: a.contains, mayContain: a.mayContain, unknown: [...a.unknown].sort(), diet: a.diet },
          nutrition: {
            total: n.total,
            partial: [...n.partial].sort(),
            lines: n.lines,
            used: n.used,
            missing: n.missing.length,
            grams: n.grams,
          },
        };
      });
      const p = partsAllergens(w.book, [{ recipeId: "rec1" }, { ref: "ing3" }, { ref: "ing7" }]);
      expect(JSON.stringify(steady({ recipes, menu: { contains: p.contains, mayContain: p.mayContain, diet: p.diet } }))).toMatchSnapshot();
    });
  }

  it("checks what a person enters", () => {
    expect(cleanAllergenInfo(null)).toEqual({ info: null });
    expect(cleanAllergenInfo({ contains: ["milk", "eggs"], mayContain: ["milk", "nuts"], diet: ["vegan"] })).toEqual({
      info: { contains: ["eggs", "milk"], mayContain: ["nuts"], diet: [...DIETS] },
    });
    expect(cleanAllergenInfo({ contains: ["shellfish"] })).toMatchObject({ field: "allergens.contains" });
    expect(cleanNutrition({ fat: 10, saturates: 12 })).toMatchObject({ field: "nutrition.saturates" });
    expect(cleanNutrition({ energyKcal: 1200 })).toMatchObject({ field: "nutrition.energyKcal" });
    // A weight with no nutrition values is kept: costing uses it (it was dropped before recipes could be costed across units).
    expect(cleanNutrition({ gramsPerMl: 1 })).toEqual({ nutrition: { gramsPerMl: 1 } });
    expect(cleanNutrition({})).toEqual({ nutrition: null });
    expect(cleanNutrition({ energyKcal: 52, salt: 0.01, source: { name: "Apple", database: "usda", id: "1" } })).toEqual({
      nutrition: { energyKcal: 52, salt: 0.01, source: { name: "Apple", database: "usda", id: "1" } },
    });
  });
});

describe("what nutrition leaves out", () => {
  it("names the ingredient on every line that can't be used, so a caller can show it once", () => {
    const book = {
      recipe: (id: string) =>
        id === "r1"
          ? {
              id: "r1",
              servings: 1,
              yield: null,
              lines: [
                { kind: "ingredient", ref: "salt", qty: 1, unit: "tsp", yieldPercent: null },
                { kind: "ingredient", ref: "salt", qty: 2, unit: "tsp", yieldPercent: null },
              ] as RecipeLine[],
            }
          : null,
      nutrition: (ref: string) => (ref === "salt" ? ({ [NUTRIENTS[0]!]: 5 } as Nutrition) : null),
      allergens: () => null,
      pack: () => null,
    };
    const n = recipeNutrition(book as never, "r1");
    expect(n.missing.map((m) => [m.ref, m.why])).toEqual([
      ["salt", "density"],
      ["salt", "density"],
    ]);
  });
});
