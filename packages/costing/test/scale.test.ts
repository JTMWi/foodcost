import { describe, expect, it } from "vitest";
import { ingredientAmounts, scaleAmount, scaleFactor, type PriceBook } from "../src/index.ts";

describe("scaling a recipe", () => {
  it("works out the factor from servings", () => {
    // 40 portions of a recipe for 8: 40 / 8 = 5
    expect(scaleFactor(8, 40)).toBe(5);
    expect(scaleFactor(8, 4)).toBe(0.5);
    expect(scaleFactor(0, 4)).toBeNull();
    expect(scaleFactor(8, 0)).toBeNull();
    expect(scaleFactor(8, Number.NaN)).toBeNull();
  });

  it("keeps weights to three figures and pieces whole or to a quarter", () => {
    // 250 g x (10 / 3) = 833.333 g -> 833 g
    expect(scaleAmount(250, "g", 10 / 3)).toEqual({ qty: 833, roughPieces: false });
    // 0.05 kg x 2/3 = 0.0333.. kg
    expect(scaleAmount(0.05, "kg", 2 / 3).qty).toBe(0.0333);
    // 2 pieces x 4/3 = 2.667 -> nearest quarter is 2.75, flagged
    expect(scaleAmount(2, "each", 4 / 3)).toEqual({ qty: 2.75, roughPieces: true });
    // 3 pieces x 2 = 6, whole
    expect(scaleAmount(3, "each", 2)).toEqual({ qty: 6, roughPieces: false });
    // 1 piece x 1.5 = 1.5 exactly, no flag
    expect(scaleAmount(1, "each", 1.5)).toEqual({ qty: 1.5, roughPieces: false });
    // servings of a sub-recipe count as pieces
    expect(scaleAmount(1, "serving", 2.5)).toEqual({ qty: 2.5, roughPieces: false });
  });

  it("agrees with what a recipe takes from stock at the new size, sub-recipes included", () => {
    const book: PriceBook = {
      pack: () => null,
      recipe: (id) =>
        id === "soup"
          ? {
              id: "soup",
              servings: 4,
              lines: [
                { kind: "ingredient", ref: "carrot", qty: 600, unit: "g", yieldPercent: null },
                { kind: "recipe", recipeId: "stock", servings: 1 },
              ],
            }
          : id === "stock"
            ? { id: "stock", servings: 2, lines: [{ kind: "ingredient", ref: "bones", qty: 1, unit: "kg" }] }
            : null,
    };
    // 10 servings of a recipe for 4: factor 2.5. Carrot 600 g -> 1500 g; stock 1 serving -> 2.5 servings -> 1.25 kg bones
    const f = scaleFactor(4, 10) ?? 0;
    const used = ingredientAmounts(book, "soup", 10).amounts;
    expect(used).toEqual([
      { ref: "carrot", qty: scaleAmount(600, "g", f).qty, unit: "g" },
      { ref: "bones", qty: 1.25, unit: "kg" },
    ]);
    expect(scaleAmount(1, "serving", f)).toEqual({ qty: 2.5, roughPieces: false });
  });
});
