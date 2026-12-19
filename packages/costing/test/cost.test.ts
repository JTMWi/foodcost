import { describe, expect, it } from "vitest";
import {
  grossFromNet,
  menuFigures,
  netFromGross,
  packCost,
  vatCode,
  recipeTotals,
  unitPrice,
  wouldLoop,
  type PriceBook,
  type Recipe,
} from "../src/index.ts";

describe("costing rules (hand-checked)", () => {
  it("costs 500 g from a 25 kg sack at €30 as 60 cents", () => {
    expect(packCost(500, "g", { priceCents: 3000, packQty: 25, packUnit: "kg" }).cents).toBeCloseTo(60, 9);
  });

  it("explains why a line cannot be costed", () => {
    expect(packCost(100, "g", { priceCents: 300, packQty: 12, packUnit: "each" }).problem).toBe("units_differ");
    expect(packCost(1, "pinch", { priceCents: 300, packQty: 1, packUnit: "kg" }).problem).toBe("unknown_unit");
    expect(packCost(1, "g", { priceCents: null as unknown as number, packQty: 1, packUnit: "kg" }).problem).toBe("no_price");
    expect(packCost(1, "g", { priceCents: -5, packQty: 1, packUnit: "kg" }).problem).toBe("no_price");
    expect(packCost(1, "g", { priceCents: 100, packQty: 0, packUnit: "kg" }).problem).toBe("no_price");
  });

  it("counts a price of 0 as free, not as unpriced", () => {
    expect(packCost(500, "ml", { priceCents: 0, packQty: 1, packUnit: "l" })).toEqual({ cents: 0 });
    expect(unitPrice({ priceCents: 0, packQty: 1, packUnit: "l" })).toEqual({ cents: 0, per: "l" });
    const book: PriceBook = {
      pack: (ref) =>
        ref === "water"
          ? { priceCents: 0, packQty: 1, packUnit: "l" }
          : ref === "salt"
            ? { priceCents: 200, packQty: 1, packUnit: "kg" }
            : null,
      recipe: () => null,
    };
    const r: Recipe = {
      id: "r",
      servings: 1,
      lines: [
        { kind: "ingredient", ref: "water", qty: 200, unit: "ml" },
        { kind: "ingredient", ref: "salt", qty: 10, unit: "g" },
      ],
    };
    expect(recipeTotals(book, r)).toMatchObject({ totalCents: 2, incompleteLines: 0 });
    const unpriced = recipeTotals(book, { ...r, lines: [...r.lines, { kind: "ingredient", ref: "mystery", qty: 1, unit: "g" }] });
    expect(unpriced.incompleteLines).toBe(1);
  });

  it("does not hang on loops that are already in the data", () => {
    const recipes: Record<string, Recipe> = {
      a: { id: "a", servings: 1, lines: [] },
      b: { id: "b", servings: 1, lines: [{ kind: "recipe", recipeId: "c", servings: 1 }] },
      c: { id: "c", servings: 1, lines: [{ kind: "recipe", recipeId: "b", servings: 1 }] },
    };
    const book: PriceBook = { pack: () => null, recipe: (id) => recipes[id] ?? null };
    expect(wouldLoop(book, "a", "b")).toBe(false);
    expect(recipeTotals(book, recipes.b!).incompleteLines).toBe(1);
  });

  it("round-trips a gross menu price through net and back", () => {
    for (const vat of [6, 12, 21])
      for (const gross of [100, 1450, 1999, 2350]) {
        expect(grossFromNet(netFromGross(gross, vat), vat)).toBe(gross);
      }
  });

  it("says when a net price is below the target", () => {
    const f = menuFigures({ costCents: 231, netPriceCents: 1295, targetPercent: 28, vatPercent: 12 });
    expect(f.foodCostPercent).toBeCloseTo(17.84, 2);
    expect(f.meetsTarget).toBe(true);
    expect(menuFigures({ costCents: 500, netPriceCents: 1000, targetPercent: 28, vatPercent: 12 }).meetsTarget).toBe(false);
    expect(menuFigures({ costCents: 500, netPriceCents: 1000, targetPercent: 0, vatPercent: 12 }).suggestedNetCents).toBeNull();
  });

  it("names the VAT code a Belgian till needs, and doesn't guess", () => {
    expect([21, 12, 6, 0].map((p) => vatCode("BE", p))).toEqual(["A", "B", "C", "D"]);
    expect(vatCode("BE", 9)).toBeNull();
    expect(vatCode("NL", 21)).toBeNull();
    expect(vatCode("BE", 0, "X")).toBe("X");
  });
});
