import { describe, expect, it } from "vitest";
import { builtinDetail, builtinFood, builtinFoods, guessNutrition, portionWeights, searchBuiltin, searchNutrition } from "../src/index.ts";

/* ADR 0028, phase 5: the USDA Foundation Foods list that ships with the app. */
describe("the built-in list", () => {
  it("says where it comes from and holds only foods with an energy value", () => {
    const list = builtinFoods();
    expect(list.source).toMatch(/USDA FoodData Central/);
    expect(list.foods.length).toBeGreaterThan(250);
    expect(list.foods.every((f) => typeof f.nutrition.energyKcal === "number")).toBe(true);
  });

  it("never carries an allergen field: USDA has none, so it can never say 'none'", () => {
    for (const f of builtinFoods().foods) expect(Object.keys(f).sort()).toEqual(["gramsPerMl", "gramsPerPiece", "id", "name", "nutrition"]);
  });

  it("finds by whole or started words, plural or not, shortest name first", () => {
    const r = searchBuiltin("eggs", 5);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((f) => /egg/i.test(f.name))).toBe(true);
    expect(searchBuiltin("flou", 3).length).toBe(3); // a started word
    expect(searchBuiltin("fl", 3)).toHaveLength(0); // two letters are too few to start a word
    expect(searchBuiltin("flour", 3).length).toBe(3);
    expect(searchBuiltin("zzzz", 3)).toEqual([]);
    expect(searchBuiltin("", 3)).toEqual([]);
  });

  it("works out density and piece weight from USDA portions", () => {
    expect(portionWeights([{ gramWeight: 240, amount: 1, measureUnit: { name: "cup" } }]).gramsPerMl).toBeCloseTo(240 / 236.588, 3);
    expect(portionWeights([{ gramWeight: 50, amount: 1, measureUnit: { name: "undetermined" }, modifier: "large" }]).gramsPerPiece).toBe(
      50,
    );
    expect(portionWeights([{ gramWeight: 0, amount: 1, measureUnit: { name: "cup" } }])).toEqual({ gramsPerMl: null, gramsPerPiece: null });
  });

  it("answers a search and a detail without any network", async () => {
    // Nothing listens at these addresses: only the built-in list can answer.
    process.env.USDA_BASE = "http://127.0.0.1:1";
    process.env.OFF_SEARCH_BASE = "http://127.0.0.1:1";
    const r = await searchNutrition({ usda: { enabled: true, key: "K" }, off: { enabled: false } }, "salt");
    const hit = r.data.find((h) => h.type === "Foundation (built in)")!;
    expect(hit).toBeTruthy();
    expect(r.errors.map((e) => e.source)).toEqual(["usda"]);
    const f = builtinFood(hit.id)!;
    expect(builtinDetail(hit.id)).toMatchObject({ gramsPerMl: f.gramsPerMl, gramsPerPiece: f.gramsPerPiece });
    expect(builtinDetail("1")).toBeNull();
    // With the switch off, the list is off too.
    await expect(searchNutrition({ usda: { enabled: false, key: "" }, off: { enabled: false } }, "salt")).rejects.toThrow(/switched off/);
  });

  it("is the last guess, used when both services fail, and only with USDA switched on", async () => {
    process.env.USDA_BASE = "http://127.0.0.1:1";
    process.env.OFF_SEARCH_BASE = "http://127.0.0.1:1";
    const on = { usda: { enabled: true, key: "K" }, off: { enabled: true } };
    const g = await guessNutrition(on, "Salt");
    expect(g).toMatchObject({ database: "USDA", nutrition: { source: { database: "usda" } } });
    expect(await guessNutrition({ usda: { enabled: false, key: "" }, off: { enabled: true } }, "Salt")).toBeNull();
  });
});
