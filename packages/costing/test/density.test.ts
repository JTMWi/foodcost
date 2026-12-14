import { describe, expect, it } from "vitest";
import {
  convertVia,
  ingredientAmounts,
  ingredientLineCost,
  packCost,
  recipeNutrition,
  recipeTotals,
  subRecipeCost,
  subServings,
  wholeServings,
  type NutritionBook,
  type Pack,
  type PriceBook,
  type Recipe,
} from "../src/index.ts";

/* Every expected number here is worked out by hand in the comment beside it. */
const close = (got: number | null | undefined, want: number) => expect(got).toBeCloseTo(want, 6);

describe("amounts across weight, volume and pieces", () => {
  it("converts through what the thing weighs, both ways", () => {
    // 2 tbsp = 2 x 14.7868 ml = 29.5736 ml; flour at 0.53 g/ml: 15.674008 g = 0.015674008 kg
    close(convertVia(2, "tbsp", "kg", { gramsPerMl: 0.53 }), 0.015674008);
    // 1 kg of oil at 0.92 g/ml: 1000 / 0.92 = 1086.956522 ml = 1.086956522 l
    close(convertVia(1, "kg", "l", { gramsPerMl: 0.92 }), 1.086956522);
    // 3 onions of 150 g = 450 g
    close(convertVia(3, "each", "g", { gramsPerPiece: 150 }), 450);
    // 1 kg of eggs of 60 g = 16.666667 eggs
    close(convertVia(1, "kg", "each", { gramsPerPiece: 60 }), 16.666667);
    // 2 eggs of 60 g, egg at 1.03 g/ml: 120 g / 1.03 = 116.504854 ml
    close(convertVia(2, "each", "ml", { gramsPerPiece: 60, gramsPerMl: 1.03 }), 116.504854);
    // Same kind of unit: no weight needed.
    close(convertVia(500, "g", "kg"), 0.5);
  });

  it("gives nothing when the weight it needs isn't known", () => {
    expect(convertVia(2, "tbsp", "kg")).toBeNull();
    expect(convertVia(2, "tbsp", "kg", {})).toBeNull();
    expect(convertVia(2, "tbsp", "kg", { gramsPerPiece: 60 })).toBeNull();
    expect(convertVia(3, "each", "kg", { gramsPerMl: 1 })).toBeNull();
    expect(convertVia(3, "each", "kg", { gramsPerPiece: 0 })).toBeNull();
    expect(convertVia(1, "handful", "kg", { gramsPerMl: 1 })).toBeNull();
  });

  it("costs a line in spoons from a pack in kilos", () => {
    const flour: Pack = { priceCents: 120, packQty: 1, packUnit: "kg", gramsPerMl: 0.53 };
    // 2 tbsp = 0.015674008 kg of a 1 kg pack at 120 cents: 1.88088096 cents
    close(packCost(2, "tbsp", flour).cents, 1.88088096);
    // Without the weight per ml it stays what it was: not costed, and saying why.
    expect(packCost(2, "tbsp", { priceCents: 120, packQty: 1, packUnit: "kg" })).toEqual({ cents: null, problem: "units_differ" });
  });

  it("costs pieces from a pack in kilos, and grams from a pack of pieces", () => {
    const onions: Pack = { priceCents: 450, packQty: 5, packUnit: "kg", gramsPerPiece: 150 };
    // 3 onions = 0.45 kg of a 5 kg bag at 450 cents: 0.45 / 5 x 450 = 40.5 cents
    close(packCost(3, "each", onions).cents, 40.5);
    const eggs: Pack = { priceCents: 600, packQty: 30, packUnit: "each", gramsPerPiece: 60 };
    // 150 g of egg = 2.5 eggs of a tray of 30 at 600 cents: 2.5 / 30 x 600 = 50 cents
    close(packCost(150, "g", eggs).cents, 50);
  });

  it("adds the yield on top, as before", () => {
    const book: PriceBook = { pack: () => ({ priceCents: 450, packQty: 5, packUnit: "kg", gramsPerPiece: 150 }), recipe: () => null };
    // 3 onions cost 40.5 cents; 90 % is usable after peeling: 40.5 / 0.9 = 45 cents
    close(ingredientLineCost(book, { kind: "ingredient", ref: "onion", qty: 3, unit: "each", yieldPercent: 90 }).cents, 45);
  });
});

describe("a recipe used by amount", () => {
  // Stock: 2 kg of bones at 300 cents a kilo = 600 cents; makes 2.5 l, counted as 10 servings.
  const stock: Recipe = {
    id: "stock",
    servings: 10,
    yield: { qty: 2.5, unit: "l" },
    lines: [{ kind: "ingredient", ref: "bones", qty: 2, unit: "kg" }],
  };
  const noYield: Recipe = { id: "plain", servings: 4, lines: [{ kind: "ingredient", ref: "bones", qty: 1, unit: "kg" }] };
  const recipes: Record<string, Recipe> = { stock, plain: noYield };
  const book: PriceBook & NutritionBook = {
    pack: (ref) => (ref === "bones" ? { priceCents: 300, packQty: 1, packUnit: "kg" } : null),
    recipe: (id) => recipes[id] ?? null,
    nutrition: (ref) => (ref === "bones" ? { energyKcal: 100 } : null),
  };
  const by = (qty: number, unit: string, recipeId = "stock") => ({ kind: "recipe" as const, recipeId, servings: 0, amount: { qty, unit } });

  it("costs the share of the batch", () => {
    // 200 ml of 2.5 l is 0.08 of the batch: 0.08 x 600 = 48 cents
    close(subRecipeCost(book, by(200, "ml"), {}, []).cents, 48);
    // 1 cup = 236.588 ml: 236.588 / 2500 x 600 = 56.78112 cents
    close(subRecipeCost(book, by(1, "cup"), {}, []).cents, 56.78112);
    // By servings it is what it was: 2 of 10 servings = 120 cents
    close(subRecipeCost(book, { kind: "recipe", recipeId: "stock", servings: 2 }, {}, []).cents, 120);
  });

  it("counts it as servings for stock and nutrition: 200 ml of 2.5 l in 10 servings is 0.8 servings", () => {
    expect(subServings(book, by(200, "ml"))).toEqual({ servings: 0.8 });
    const soup: Recipe = { id: "soup", servings: 2, lines: [by(500, "ml")] };
    recipes.soup = soup;
    // 500 ml is 0.2 of the batch, which takes 2 kg of bones: 0.4 kg for 2 servings of soup; for 4 servings 0.8 kg
    expect(ingredientAmounts(book, "soup", 4)).toEqual({ amounts: [{ ref: "bones", qty: 0.8, unit: "kg" }], problems: [] });
    // Soup costs 0.2 x 600 = 120 cents, 60 a serving
    expect(recipeTotals(book, soup)).toEqual({ totalCents: 120, incompleteLines: 0, perServingCents: 60 });
    // Bones: 100 kcal per 100 g; the batch has 2000 g = 2000 kcal; 0.2 of it = 400 kcal in the soup
    close(recipeNutrition(book, "soup").total.energyKcal, 400);
  });

  it("says why when the share can't be worked out", () => {
    expect(subRecipeCost(book, by(200, "ml", "plain"), {}, [])).toMatchObject({ cents: null, problem: "no_yield" });
    expect(subRecipeCost(book, by(200, "g"), {}, [])).toMatchObject({ cents: null, problem: "units_differ" });
    expect(subRecipeCost(book, by(200, "ml", "gone"), {}, [])).toMatchObject({ cents: null, problem: "recipe_missing" });
    expect(subServings(book, by(200, "ml", "plain"))).toEqual({ servings: null, problem: "no_yield" });
    recipes.broth = { id: "broth", servings: 1, lines: [by(200, "ml", "plain"), by(0, "ml")] };
    // One line that can't be costed; the empty line is left out, not counted as a problem.
    expect(recipeTotals(book, recipes.broth)).toEqual({ totalCents: 0, incompleteLines: 1, perServingCents: 0 });
    expect(ingredientAmounts(book, "broth", 1)).toEqual({ amounts: [], problems: [{ recipeId: "plain", problem: "no_yield" }] });
  });
});

describe("whole servings left of what a recipe makes", () => {
  // 2 kg in 8 servings: 250 g each.
  const stew = { servings: 8, yield: { qty: 2, unit: "kg" } };
  it("rounds down to whole servings, in any unit of the same kind", () => {
    expect(wholeServings({ qty: 1.7, unit: "kg" }, stew)).toBe(6); // 6.8
    expect(wholeServings({ qty: 1750, unit: "g" }, stew)).toBe(7); // exactly 7
    expect(wholeServings({ qty: 1749, unit: "g" }, stew)).toBe(6);
    expect(wholeServings({ qty: 249, unit: "g" }, stew)).toBe(0);
    expect(wholeServings({ qty: 0, unit: "kg" }, stew)).toBe(0);
    // Never below nothing, and rounding in the fourth decimal does not cost a serving: 3 x 0.3333 l of 1 l in 3.
    expect(wholeServings({ qty: -1, unit: "kg" }, stew)).toBe(0);
    expect(wholeServings({ qty: 0.9999, unit: "l" }, { servings: 3, yield: { qty: 1, unit: "l" } })).toBe(2);
    expect(wholeServings({ qty: 0.75, unit: "kg" }, { servings: 3, yield: { qty: 0.75, unit: "kg" } })).toBe(3);
  });
  it("says nothing when the recipe does not say how much it makes in a unit like that", () => {
    expect(wholeServings({ qty: 1, unit: "l" }, stew)).toBeNull();
    expect(wholeServings({ qty: 1, unit: "kg" }, { servings: 8, yield: null })).toBeNull();
    expect(wholeServings({ qty: 1, unit: "kg" }, { servings: 0, yield: { qty: 2, unit: "kg" } })).toBeNull();
    expect(wholeServings({ qty: 1, unit: "kg" }, null)).toBeNull();
  });
});
