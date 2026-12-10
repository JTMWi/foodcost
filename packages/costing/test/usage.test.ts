import { describe, expect, it } from "vitest";
import { convertQty, ingredientAmounts, type PriceBook, type Recipe } from "../src/index.ts";

const book = (recipes: Recipe[]): PriceBook => ({ pack: () => null, recipe: (id) => recipes.find((r) => r.id === id) ?? null });

describe("what a recipe takes from stock", () => {
  it("converts between units of the same kind only", () => {
    expect(convertQty(1500, "g", "kg")).toBe(1.5);
    expect(convertQty(2, "l", "ml")).toBe(2000);
    expect(convertQty(1, "kg", "each")).toBeNull();
    expect(convertQty(1, "stone", "kg")).toBeNull();
  });

  it("scales lines to the servings, adds back yield and goes through sub-recipes", () => {
    const b = book([
      {
        id: "soup",
        servings: 10,
        lines: [
          { kind: "ingredient", ref: "carrot", qty: 800, unit: "g", yieldPercent: 80 },
          { kind: "recipe", recipeId: "stock", servings: 2 },
          { kind: "ingredient", ref: "", qty: 5, unit: "g" },
        ],
      },
      { id: "stock", servings: 4, lines: [{ kind: "ingredient", ref: "bones", qty: 2, unit: "kg" }] },
    ]);
    const r = ingredientAmounts(b, "soup", 5);
    expect(r.problems).toEqual([]);
    expect(r.amounts).toEqual([
      { ref: "carrot", qty: 500, unit: "g" },
      { ref: "bones", qty: 0.5, unit: "kg" },
    ]);
  });

  it("reports loops and recipes without servings instead of hanging", () => {
    const b = book([
      { id: "a", servings: 1, lines: [{ kind: "recipe", recipeId: "b", servings: 1 }] },
      {
        id: "b",
        servings: 1,
        lines: [
          { kind: "recipe", recipeId: "a", servings: 1 },
          { kind: "recipe", recipeId: "c", servings: 1 },
        ],
      },
      { id: "c", servings: 0, lines: [] },
    ]);
    expect(ingredientAmounts(b, "a", 1).problems).toEqual([
      { recipeId: "a", problem: "recipe_uses_itself" },
      { recipeId: "c", problem: "no_servings" },
    ]);
    expect(ingredientAmounts(b, "x", 1).problems).toEqual([{ recipeId: "x", problem: "recipe_missing" }]);
  });
});
