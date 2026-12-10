import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createIngredient, deleteIngredient, deleteRecipe, getMenuItem, getMenuSettings, InputError, listMenuItems, saveMenuItem, saveRecipe, setMenuSettings,
  type MenuSettings,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `menu-${++n}`, now: 1_765_000_000_000 });
const BE: MenuSettings = { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 } };

for (const target of TARGETS) {
  describe(`menu items on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"]) {
        await admin.kysely.insertInto("companies").values({
          id: c, name: c, slug: c, country: "BE", currency: "EUR", prices_include_tax: 1, enterprise_number: null, employer_number: null,
        }).execute();
      }
      await withCompany(db, "a", async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 3000, qty: 25, unit: "kg" } });
        ids.cheese = await createIngredient(s, ctx(), { name: "Cheese", pack: { priceCents: 1600, qty: 1, unit: "kg" } });
        ids.basil = await createIngredient(s, ctx(), { name: "Basil" });
        // 1000 g flour = 120 cents, 4 servings: 30 cents each.
        ids.base = await saveRecipe(s, ctx(), { name: "Pizza base", servings: 4, lines: [{ ingredientId: ids.flour!, qty: 1000, unit: "g" }] });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("works out cost, food cost and the suggested price per channel", async () => {
      ids.pizza = await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), {
        name: "Pizza margherita", category: "Mains",
        prices: [{ channel: "takeaway", priceCents: 1060, vatPercent: 6 }, { channel: "dine_in", priceCents: 1120, vatPercent: 12 }],
        // 1 base (30) + 125 g cheese (200) = 230 cents.
        components: [{ recipeId: ids.base!, qty: 1 }, { ingredientId: ids.cheese!, qty: 125, unit: "g" }],
      }));
      const v = (await withCompany(db, "a", (s) => getMenuItem(s, ids.pizza!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE })))!;
      expect(v.cost).toEqual({ cents: 230, incompleteComponents: 0 });
      expect(v.channels!.map((c) => c.channel)).toEqual(["dine_in", "takeaway"]);
      const [dine, take] = v.channels!;
      expect(dine!.netCents).toBe(1000);
      expect(dine!.foodCostPercent).toBeCloseTo(23, 9);
      expect(dine!.meetsTarget).toBe(true);
      expect(take!.netCents).toBe(1000);
      expect(v.targetPercent).toBe(30);
      expect(v.ownTargetPercent).toBeNull();

      const list = await withCompany(db, "a", (s) => listMenuItems(s, { withCosts: true, pricesIncludeTax: true, settings: BE }));
      expect(list[0]!.main!.channel).toBe("dine_in");
      expect(list[0]!.main!.foodCostPercent).toBeCloseTo(23, 9);
    });

    it("flags components without a price and uses the item's own target", async () => {
      ids.salad = await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), {
        name: "Caprese", targetPercent: 20,
        prices: [{ channel: "dine_in", priceCents: 1120, vatPercent: 12 }],
        components: [{ ingredientId: ids.cheese!, qty: 150, unit: "g" }, { ingredientId: ids.basil!, qty: 5, unit: "g" }],
      }));
      const v = (await withCompany(db, "a", (s) => getMenuItem(s, ids.salad!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE })))!;
      expect(v.cost).toEqual({ cents: 240, incompleteComponents: 1 });
      expect(v.components[1]!.problem).toBe("no_price");
      expect(v.components[0]!.incomplete).toBeUndefined();
      expect(v.channels![0]!.meetsTarget).toBe(false);
      expect(v.channels![0]!.suggestedNetCents).toBeCloseTo(1200, 9);
    });

    it("gives a cook the dish without any money, and other companies nothing", async () => {
      const v = await withCompany(db, "a", (s) => getMenuItem(s, ids.pizza!, { withCosts: false, withPrices: false, pricesIncludeTax: true, settings: BE }));
      expect(JSON.stringify(v)).not.toMatch(/cents|channels|"prices"|cost/i);
      const list = await withCompany(db, "a", (s) => listMenuItems(s, { withCosts: false, pricesIncludeTax: true, settings: BE }));
      expect(JSON.stringify(list)).not.toMatch(/cents|"main"/i);
      expect(await withCompany(db, "b", (s) => getMenuItem(s, ids.pizza!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE }))).toBeNull();
    });

    it("refuses bad input and deleting what a menu item uses", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(saveMenuItem(s, ctx(), { name: "pizza  Margherita", prices: [], components: [] })).rejects.toThrow(/already a menu item/);
        await expect(saveMenuItem(s, ctx(), { name: "X", prices: [{ channel: "dine_in", priceCents: 100, vatPercent: 12 }, { channel: "dine_in", priceCents: 200, vatPercent: 12 }], components: [] })).rejects.toThrow(/one price/);
        await expect(saveMenuItem(s, ctx(), { name: "X", prices: [{ channel: "dine_in", priceCents: 10.5, vatPercent: 12 }], components: [] })).rejects.toBeInstanceOf(InputError);
        await expect(saveMenuItem(s, ctx(), { name: "X", prices: [], components: [{ ingredientId: ids.cheese!, qty: 1, unit: "scoop" }] })).rejects.toThrow(/unit/);
        await expect(deleteRecipe(s, ctx(), ids.base!)).rejects.toThrow(/menu item/);
        await expect(deleteIngredient(s, ctx(), ids.cheese!)).rejects.toThrow(/The dish "Pizza margherita" still uses this ingredient/);
      });
    });

    it("undoes a whole save in one step", async () => {
      const c = ctx();
      await withCompany(db, "a", (s) => saveMenuItem(s, c, {
        name: "Pizza margherita", prices: [{ channel: "dine_in", priceCents: 1500, vatPercent: 12 }], components: [{ recipeId: ids.base!, qty: 2 }],
      }, ids.pizza));
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), c.batchId));
      const v = (await withCompany(db, "a", (s) => getMenuItem(s, ids.pizza!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE })))!;
      expect(v.prices!.map((p) => p.priceCents)).toEqual([1120, 1060]);
      expect(v.cost!.cents).toBe(230);
    });

    it("keeps menu defaults per company, starting from the country's VAT", async () => {
      expect(await withCompany(db, "a", (s) => getMenuSettings(s, "BE"))).toEqual(BE);
      await withCompany(db, "a", async (s) => {
        await expect(setMenuSettings(s, { targetPercent: 0, vat: BE.vat })).rejects.toThrow(/target/i);
        await setMenuSettings(s, { targetPercent: 28, vat: { dine_in: 12, takeaway: 6, delivery: 12 } });
      });
      expect((await withCompany(db, "a", (s) => getMenuSettings(s, "BE"))).targetPercent).toBe(28);
      expect((await withCompany(db, "b", (s) => getMenuSettings(s, "BE"))).targetPercent).toBe(30);
    });
  });
}
