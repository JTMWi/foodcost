import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  builtinDetail,
  builtinFood,
  builtinFoods,
  foodLists,
  guessNutrition,
  portionWeights,
  searchBuiltin,
  searchNutrition,
  type NutritionConfig,
} from "../src/index.ts";
import { cleanNutrition } from "@foodcost/costing";

/*
 * The food lists that ship with the app (ADR 0028, phase 5): one folder each under src/foods. A list is taken out by deleting its
 * folder, so the tests about one list by name are skipped when that list is gone, and the rest hold for whatever is there.
 */
const has = (key: string) => foodLists().some((l) => l.key === key);
// Nothing listens at these addresses: only the built-in lists can answer.
const offline = () => {
  process.env.USDA_BASE = "http://127.0.0.1:1";
  process.env.OFF_SEARCH_BASE = "http://127.0.0.1:1";
};
const only = (...keys: string[]): NutritionConfig => ({
  usda: { enabled: keys.includes("usda"), key: "K" },
  off: { enabled: false },
  listsOff: foodLists()
    .map((l) => l.key)
    .filter((k) => !keys.includes(k)),
});

describe("the built-in lists", () => {
  it("are the folders under src/foods, each with its credit, licence and where it comes from", () => {
    const folders = readdirSync(new URL("../src/foods/", import.meta.url), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    expect(
      foodLists()
        .map((l) => l.key)
        .sort(),
    ).toEqual(folders.sort());
    for (const l of foodLists()) {
      expect(l.credit.length, l.key).toBeGreaterThan(20);
      expect(l.licence.length, l.key).toBeGreaterThan(5);
      expect(l.url, l.key).toMatch(/^https:\/\//);
      expect(l.published, l.key).toMatch(/^\d{4}/);
      // The way to make the list again from the publisher's file stays with it.
      expect(existsSync(new URL(`../src/foods/${l.key}/build.mjs`, import.meta.url)), l.key).toBe(true);
    }
  });

  it("hold only foods with an energy value and numbers an ingredient can be saved with", () => {
    for (const l of foodLists()) {
      const foods = builtinFoods(l.key);
      expect(foods.length, l.key).toBe(l.foods);
      expect(new Set(foods.map((f) => f.id)).size, l.key).toBe(foods.length);
      for (const f of foods) {
        expect(typeof f.nutrition.energyKcal, `${l.key} ${f.name}`).toBe("number");
        const saved = cleanNutrition({ ...f.nutrition, ...(f.gramsPerMl ? { gramsPerMl: f.gramsPerMl } : {}) });
        if ("error" in saved) throw new Error(`${l.key}, ${f.name}: ${saved.error}`);
      }
    }
  });

  it("never carry an allergen field: no publisher lists them, so a list can never say 'none'", () => {
    const allowed = new Set(["alt", "gramsPerMl", "gramsPerPiece", "id", "name", "nutrition"]);
    for (const l of foodLists()) for (const f of builtinFoods(l.key)) for (const k of Object.keys(f)) expect(allowed.has(k), k).toBe(true);
  });

  it("finds by whole or started words, plural or not, shortest name first, a few per list", () => {
    const r = searchBuiltin("eggs", 5);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every(({ food }) => /egg|oeuf|œuf/i.test([food.name, ...(food.alt ?? [])].join(" ")))).toBe(true);
    expect(searchBuiltin("flou", 3).length).toBe(3); // a started word
    expect(searchBuiltin("fl", 3)).toHaveLength(0); // two letters are too few to start a word
    expect(searchBuiltin("flour", 3).length).toBe(3);
    expect(searchBuiltin("zzzz", 3)).toEqual([]);
    expect(searchBuiltin("", 3)).toEqual([]);
    // No list gives more than four, however many it has.
    const perList = new Map<string, number>();
    for (const { list } of searchBuiltin("cheese", 100)) perList.set(list.key, (perList.get(list.key) ?? 0) + 1);
    expect(Math.max(...perList.values())).toBeLessThanOrEqual(4);
    // Only the lists asked for.
    expect(searchBuiltin("cheese", 100, (l) => l.key === "none")).toEqual([]);
  });

  it("works out density and piece weight from USDA portions", () => {
    expect(portionWeights([{ gramWeight: 240, amount: 1, measureUnit: { name: "cup" } }]).gramsPerMl).toBeCloseTo(240 / 236.588, 3);
    expect(portionWeights([{ gramWeight: 50, amount: 1, measureUnit: { name: "undetermined" }, modifier: "large" }]).gramsPerPiece).toBe(
      50,
    );
    expect(portionWeights([{ gramWeight: 0, amount: 1, measureUnit: { name: "cup" } }])).toEqual({ gramsPerMl: null, gramsPerPiece: null });
    // An ounce is not a piece.
    expect(portionWeights([{ gramWeight: 28.35, amount: 1, measureUnit: { name: "undetermined" }, modifier: "oz" }])).toEqual({
      gramsPerMl: null,
      gramsPerPiece: null,
    });
  });

  it.skipIf(!has("usda-foundation"))("answers a search and a detail without any network", async () => {
    offline();
    const r = await searchNutrition(only("usda"), "salt");
    const hit = r.data.find((h) => h.type === "Foundation (built in)")!;
    expect(hit).toBeTruthy();
    expect(hit.source).toBe("usda");
    expect(r.errors.map((e) => e.source)).toEqual(["usda"]);
    const f = builtinFood(hit.id)!;
    expect(builtinDetail(hit.id)).toMatchObject({ gramsPerMl: f.gramsPerMl, gramsPerPiece: f.gramsPerPiece });
    expect(builtinDetail("1")).toBeNull();
    // With the switch off, USDA's lists are off too; with every list off there is nothing left to ask.
    expect((await searchNutrition({ ...only(), listsOff: [] }, "salt")).data.every((h) => h.source !== "usda")).toBe(true);
    await expect(searchNutrition(only(), "salt")).rejects.toThrow(/switched off/);
  });

  it.skipIf(!has("usda-foundation"))("is the last guess, used when both services fail, and only from lists that are on", async () => {
    offline();
    const g = await guessNutrition({ ...only("usda"), off: { enabled: true } }, "Salt");
    expect(g).toMatchObject({ database: "USDA", nutrition: { source: { database: "usda" } } });
    expect(await guessNutrition({ ...only(), off: { enabled: true } }, "Salt")).toBeNull();
  });

  it.skipIf(!has("ciqual"))("finds a Ciqual food by its French name and says which list it is from", async () => {
    offline();
    const r = await searchNutrition(only("ciqual"), "poireau cru");
    expect(r.errors).toEqual([]);
    expect(r.data[0]).toMatchObject({ source: "ciqual", sourceName: "Ciqual, ANSES", name: "Leek, raw", brand: "" });
    // Ciqual's own numbers for raw leek, per 100 g.
    expect(r.data[0]!.nutrition).toMatchObject({ energyKcal: 32.3, protein: 1.49, fibre: 2.27 });
    expect(r.data[0]!.note).toMatch(/Ciqual 2020/);
    // Asking for one live database leaves the other publishers' lists out.
    await expect(searchNutrition(only("ciqual"), "poireau", { source: "usda" })).rejects.toThrow(/switched off/);
    const g = await guessNutrition(only("ciqual"), "Leek, raw");
    expect(g).toMatchObject({ from: "Leek, raw", database: "Ciqual, ANSES", nutrition: { source: { database: "Ciqual, ANSES" } } });
  });

  it.skipIf(!has("swiss"))("brings the Swiss list's density along, so spoons and litres can be costed", async () => {
    offline();
    const r = await searchNutrition(only("swiss"), "olive oil");
    expect(r.data[0]).toMatchObject({ source: "swiss", name: "Olive oil", nutrition: { energyKcal: 900, fat: 100, gramsPerMl: 0.92 } });
  });

  it.skipIf(!has("cofid"))("says with every CoFID food that its carbohydrate is counted the UK way", async () => {
    offline();
    const r = await searchNutrition(only("cofid"), "butter salted");
    expect(r.data[0]).toMatchObject({ source: "cofid", sourceName: "CoFID, UK", name: "Butter, salted" });
    // Sodium 730 mg per 100 g in the file: 1.83 g salt.
    expect(r.data[0]!.nutrition).toMatchObject({ energyKcal: 744, fat: 82.2, salt: 1.83 });
    expect(r.data[0]!.note).toMatch(/UK way/);
  });

  it.skipIf(!has("usda-sr-legacy"))("answers USDA's older list as USDA, with its weights from the detail", async () => {
    offline();
    const r = await searchNutrition(only("usda"), "egg whole raw fresh");
    const hit = r.data.find((h) => h.type === "SR Legacy (built in)")!;
    expect(hit).toMatchObject({ source: "usda", name: "Egg, whole, raw, fresh", nutrition: { energyKcal: 143 } });
    expect(hit.sourceName).toBeUndefined();
    expect(builtinDetail(hit.id)).toMatchObject({ gramsPerPiece: 50 });
  });
});
