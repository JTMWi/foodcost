import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, deleteRecipe, listIngredients, saveMenuItem, saveRecipe, updateIngredient } from "@foodcost/kitchen";
import {
  createLocation,
  finishStocktake,
  getStock,
  getStocktake,
  itemHistory,
  orderSuggestions,
  recordCount,
  recordUsage,
  startStocktake,
  stockValueReport,
  stopTracking,
  trackItem,
  wasteReport,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `prep-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`what the kitchen makes itself, and what stock cost at the time, on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);
    const item = async (id: string) => (await a((s) => getStock(s, { withValue: true }))).items.find((i) => i.id === ids[id])!;

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await admin.kysely
        .insertInto("sites")
        .values({
          id: "site-a",
          company_id: "a",
          name: "Main",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await a(async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 200, qty: 1, unit: "kg" } });
        ids.oil = await createIngredient(s, ctx(), {
          name: "Olive oil",
          pack: { priceCents: 1000, qty: 1, unit: "kg" },
          nutrition: { gramsPerMl: 0.92 },
        });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.dry = await createLocation(s, ctx(), { name: "Dry store" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.dry!] });
        await recordCount(s, { itemId: ids.flourItem!, locationId: ids.dry!, qty: 10, userId: "u1" });
        // 4 kg of flour (and water) makes 5 kg of dough in 10 balls: €8.00 the batch, €1.60 a kilo.
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 10,
          yield: { qty: 5, unit: "kg" },
          lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }],
        });
        ids.pizza = await saveRecipe(s, ctx(), { name: "Pizza", servings: 1, lines: [{ subRecipeId: ids.dough!, qty: 250, unit: "g" }] });
        ids.dish = await saveMenuItem(s, ctx(), { name: "Pizza margherita", prices: [], components: [{ recipeId: ids.pizza!, qty: 1 }] });
        ids.soup = await saveRecipe(s, ctx(), { name: "Soup", servings: 4, lines: [{ ingredientId: ids.flour!, qty: 10, unit: "g" }] });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("values stock counted in litres of something bought by the kilo", async () => {
      ids.oilItem = await a((s) => trackItem(s, ctx(), { ingredientId: ids.oil!, unit: "l", locationIds: [ids.dry!] }));
      await a((s) => recordCount(s, { itemId: ids.oilItem!, locationId: ids.dry!, qty: 2, userId: "u1" }));
      // 2 l x 0.92 kg a litre = 1.84 kg at €10.00
      expect((await item("oilItem")).valueCents).toBeCloseTo(1840, 6);
      const report = await a((s) => stockValueReport(s));
      expect(report.unpriced).toBe(0);
      expect(report.valueCents).toBe(2000 + 1840);
    });

    it("keeps track of a recipe that says how much it makes, in a unit of that kind", async () => {
      await expect(a((s) => trackItem(s, ctx(), { recipeId: ids.soup!, unit: "l", locationIds: [ids.cooler!] }))).rejects.toMatchObject({
        field: "recipeId",
        message: expect.stringMatching(/doesn't say how much it makes/),
      });
      await expect(a((s) => trackItem(s, ctx(), { recipeId: ids.dough!, unit: "l", locationIds: [ids.cooler!] }))).rejects.toMatchObject({
        field: "unit",
      });
      ids.doughItem = await a((s) => trackItem(s, ctx(), { recipeId: ids.dough!, unit: "kg", minQty: 5, locationIds: [ids.cooler!] }));
      expect(await item("doughItem")).toMatchObject({ name: "Dough", made: true, recipeId: ids.dough, total: 0, valueCents: 0 });
      await expect(a((s) => trackItem(s, ctx(), { recipeId: ids.dough!, unit: "kg", locationIds: [ids.cooler!] }))).rejects.toMatchObject({
        field: "recipeId",
      });
      // It is not on the price list, can't go into a recipe as an ingredient, and is never ordered.
      const prepId = (await item("doughItem")).ingredientId;
      expect((await a((s) => listIngredients(s, { withPrices: true }))).map((i) => i.name)).toEqual(["Flour", "Olive oil"]);
      await expect(
        a((s) => saveRecipe(s, ctx(), { name: "Wrong", servings: 1, lines: [{ ingredientId: prepId, qty: 1, unit: "kg" }] })),
      ).rejects.toThrow(/made here/);
      await expect(a((s) => updateIngredient(s, ctx(), prepId, { name: "Other" }))).rejects.toThrow(/follows its recipe/);
      expect((await a((s) => orderSuggestions(s))).flatMap((g) => g.lines.map((l) => l.name))).not.toContain("Dough");
    });

    it("fills that stock when the recipe is made, and takes its ingredients off", async () => {
      // 5 balls: half a batch. 2 kg of flour goes, 2.5 kg of dough comes.
      const r = await a((s) => recordUsage(s, { kind: "made", recipeId: ids.dough!, qty: 5, userId: "u1" }));
      expect(r.moves.map((m) => [m.name, m.qty, m.unit])).toEqual([["Flour", 2, "kg"]]);
      expect(r.made).toMatchObject({ name: "Dough", qty: 2.5, unit: "kg", locationId: ids.cooler });
      expect((await item("flourItem")).total).toBe(8);
      // Worth what went in: 2.5 kg at €1.60.
      expect(await item("doughItem")).toMatchObject({ total: 2.5, valueCents: 400 });
      // The event keeps the amounts with the price of one unit at that moment; what was made is a negative "taken off".
      const [e] = await admin.kysely.selectFrom("events").select("payload").where("id", "=", r.eventId).execute();
      expect(JSON.parse(e!.payload).moves).toEqual([
        { itemId: ids.flourItem, ingredientId: ids.flour, locationId: ids.dry, qty: 2, unit: "kg", unitCents: 200 },
        {
          itemId: ids.doughItem,
          ingredientId: (await item("doughItem")).ingredientId,
          locationId: ids.cooler,
          qty: -2.5,
          unit: "kg",
          unitCents: 160,
        },
      ]);
      const story = await a((s) => itemHistory(s, ids.doughItem!));
      expect(story.map((h) => [h.kind, h.changes])).toEqual([["made", [{ locationId: ids.cooler, qty: 2.5 }]]]);
    });

    it("takes a sold dish and a thrown-away portion from the ready-made stock, not from its ingredients again", async () => {
      // 2 pizzas of 250 g of dough each.
      const sold = await a((s) => recordUsage(s, { kind: "sold", menuItemId: ids.dish!, qty: 2, userId: "u1" }));
      expect(sold.moves.map((m) => [m.name, m.qty, m.unit])).toEqual([["Dough", 0.5, "kg"]]);
      // One ball (a tenth of 5 kg) dropped.
      const dropped = await a((s) =>
        recordUsage(s, { kind: "wasted", recipeId: ids.dough!, qty: 1, reason: "Dropped or broken", userId: "u1" }),
      );
      expect(dropped.moves.map((m) => [m.name, m.qty, m.unit])).toEqual([["Dough", 0.5, "kg"]]);
      expect((await item("doughItem")).total).toBe(1.5);
      expect((await item("flourItem")).total).toBe(8);
      // More sold than there is: the rest is short, as for anything else in stock.
      const many = await a((s) => recordUsage(s, { kind: "sold", menuItemId: ids.dish!, qty: 8, userId: "u1" }));
      expect(many.short.map((x) => [x.name, x.qty])).toEqual([["Dough", 0.5]]);
      expect((await item("doughItem")).total).toBe(0);
    });

    it("keeps what a past period cost when a price changes later", async () => {
      const take = await a((s) => startStocktake(s, { userId: "u1" }));
      await a((s) =>
        recordCount(s, { itemId: ids.flourItem!, locationId: ids.dry!, qty: 7, userId: "u1", stocktakeId: take.stocktake.id }),
      );
      await a((s) => finishStocktake(s, { id: take.stocktake.id, userId: "u1" }));
      await a((s) => recordUsage(s, { kind: "wasted", ingredientId: ids.flour!, qty: 1, unit: "kg", reason: "Spoiled", userId: "u1" }));
      const before = await a((s) => wasteReport(s, { from: "2000-01-01", to: "2999-01-01" }));
      // Flour doubles in price: dough made from now on costs twice as much too.
      await a((s) => updateIngredient(s, ctx(), ids.flour!, { pack: { priceCents: 400, qty: 1, unit: "kg" } }));
      const after = await a((s) => wasteReport(s, { from: "2000-01-01", to: "2999-01-01" }));
      // 0.5 kg of dough at €1.60 and 1 kg of flour at €2.00, as on the day.
      expect(after).toEqual(before);
      expect(after.reasons.map((r) => [r.reason, r.valueCents])).toEqual([
        ["Spoiled", 200],
        ["Dropped or broken", 80],
      ]);
      // The stocktake keeps its money (1 kg short at €2.00, 7 kg found); what is in stock now is worth today's price.
      const view = await a((s) => getStocktake(s, take.stocktake.id, { withValue: true }));
      expect(view.items.map((i) => [i.name, i.foundCents, i.differenceCents, i.unitCents])).toEqual([["Flour", 1400, -200, 200]]);
      expect((await item("flourItem")).valueCents).toBe(6 * 400);
    });

    it("follows its recipe: renamed with it, kept while it is in stock", async () => {
      await a((s) =>
        saveRecipe(
          s,
          ctx(),
          { name: "Pizza dough", servings: 10, yield: { qty: 5, unit: "kg" }, lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }] },
          ids.dough,
        ),
      );
      expect((await item("doughItem")).name).toBe("Pizza dough");
      await expect(
        a((s) =>
          saveRecipe(
            s,
            ctx(),
            { name: "Pizza dough", servings: 10, yield: { qty: 5, unit: "l" }, lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }] },
            ids.dough,
          ),
        ),
      ).rejects.toMatchObject({ field: "yield.unit" });
      ids.focaccia = await a((s) =>
        saveRecipe(s, ctx(), {
          name: "Focaccia",
          servings: 2,
          yield: { qty: 1, unit: "kg" },
          lines: [{ ingredientId: ids.flour!, qty: 1, unit: "kg" }],
        }),
      );
      ids.focacciaItem = await a((s) => trackItem(s, ctx(), { recipeId: ids.focaccia!, unit: "kg", locationIds: [ids.cooler!] }));
      await expect(a((s) => deleteRecipe(s, ctx(), ids.focaccia!))).rejects.toThrow(/kept track of in stock/);
      await a((s) => stopTracking(s, ctx(), ids.focacciaItem!));
      await a((s) => deleteRecipe(s, ctx(), ids.focaccia!));
      expect((await a((s) => getStock(s))).items.map((i) => i.name)).toEqual(["Flour", "Olive oil", "Pizza dough"]);
    });
  });
}
