import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, saveMenuItem, saveRecipe } from "@foodcost/kitchen";
import { levelsAgree } from "./agree.ts";
import { createLocation, getStock, recordCount, recordUsage, trackItem } from "../src/index.ts";

/* A dish may take an amount of a recipe (150 g of the stew) instead of servings: selling it takes that share off stock. */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `dish-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`selling a dish that takes an amount of a recipe on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const total = async (item: string) => (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.total;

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
        ids.beans = await createIngredient(s, ctx(), { name: "Beans" });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.beansItem = await trackItem(s, ctx(), { ingredientId: ids.beans!, unit: "kg", locationIds: [ids.cooler!] });
        await recordCount(s, { itemId: ids.beansItem!, locationId: ids.cooler!, qty: 10, userId: "u1" });
        // 2 kg of beans make 2 kg of stew in 8 servings of 250 g.
        ids.stew = await saveRecipe(s, ctx(), {
          name: "Bean stew",
          servings: 8,
          yield: { qty: 2, unit: "kg" },
          lines: [{ ingredientId: ids.beans!, qty: 2, unit: "kg" }],
        });
        ids.small = await saveMenuItem(s, ctx(), {
          name: "Stew, small",
          prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
          components: [{ recipeId: ids.stew!, qty: 150, unit: "g" }],
        });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("takes the ingredients of that share: 2 dishes of 150 g are 0.3 kg of the 2 kg batch, so 0.3 kg of beans", async () => {
      const r = await a((s) => recordUsage(s, { kind: "sold", menuItemId: ids.small!, qty: 2, userId: "u1" }));
      expect(r.moves.map((m) => [m.name, m.qty, m.unit])).toEqual([["Beans", 0.3, "kg"]]);
      expect(r.problems).toEqual([]);
      expect(await total("beansItem")).toBe(9.7);
    });

    it("takes it from the stew's own stock where the stew is kept ready-made", async () => {
      ids.stewItem = await a((s) => trackItem(s, ctx(), { recipeId: ids.stew!, unit: "kg", locationIds: [ids.cooler!] }));
      // A batch made: 2 kg of beans go, 2 kg of stew come in.
      await a((s) => recordUsage(s, { kind: "made", recipeId: ids.stew!, qty: 8, userId: "u1" }));
      expect([await total("beansItem"), await total("stewItem")]).toEqual([7.7, 2]);
      // 3 dishes of 150 g: 0.45 kg of stew, and no beans.
      const r = await a((s) => recordUsage(s, { kind: "sold", menuItemId: ids.small!, qty: 3, userId: "u1" }));
      expect(r.moves.map((m) => [m.itemId, m.qty, m.unit])).toEqual([[ids.stewItem, 0.45, "kg"]]);
      expect([await total("beansItem"), await total("stewItem")]).toEqual([7.7, 1.55]);
      // What is left of the stew: 1.55 kg in servings of 250 g is 6.2, so 6 whole servings, and the exact amount with it.
      const items = (await a((s) => getStock(s))).items;
      expect(items.map((i) => [i.name, i.total, i.unit, i.servings])).toEqual([
        ["Bean stew", 1.55, "kg", 6],
        ["Beans", 7.7, "kg", undefined],
      ]);
    });

    it("says so, and takes nothing, when the recipe no longer says how much it makes", async () => {
      const lines = [{ ingredientId: ids.beans!, qty: 1, unit: "kg" }];
      const mash = await a((s) => saveRecipe(s, ctx(), { name: "Bean mash", servings: 4, yield: { qty: 1, unit: "kg" }, lines }));
      const side = await a((s) =>
        saveMenuItem(s, ctx(), {
          name: "Mash, side",
          prices: [{ channel: "dine_in", priceCents: 400, vatPercent: 12 }],
          components: [{ recipeId: mash, qty: 100, unit: "g" }],
        }),
      );
      // The yield is taken off the recipe after the dish was saved: 100 g is no longer a share of anything.
      await a((s) => saveRecipe(s, ctx(), { name: "Bean mash", servings: 4, yield: null, lines }, mash));
      const r = await a((s) => recordUsage(s, { kind: "sold", menuItemId: side, qty: 1, userId: "u1" }));
      expect(r.moves).toEqual([]);
      expect(r.problems).toEqual([{ recipeId: mash, problem: "no_yield" }]);
      expect([await total("beansItem"), await total("stewItem")]).toEqual([7.7, 1.55]);
    });
  });
}
