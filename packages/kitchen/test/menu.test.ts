import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createIngredient,
  deleteIngredient,
  deleteRecipe,
  getMenuItem,
  getMenuSettings,
  InputError,
  listMenuItems,
  listRecipes,
  saveMenuItem,
  saveRecipe,
  setMenuSettings,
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
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: c,
            slug: c,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
      }
      await withCompany(db, "a", async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 3000, qty: 25, unit: "kg" } });
        ids.cheese = await createIngredient(s, ctx(), { name: "Cheese", pack: { priceCents: 1600, qty: 1, unit: "kg" } });
        ids.basil = await createIngredient(s, ctx(), { name: "Basil" });
        // 1000 g flour = 120 cents, 4 servings: 30 cents each.
        ids.base = await saveRecipe(s, ctx(), {
          name: "Pizza base",
          servings: 4,
          lines: [{ ingredientId: ids.flour!, qty: 1000, unit: "g" }],
        });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("works out cost, food cost and the suggested price per channel", async () => {
      ids.pizza = await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), {
          name: "Pizza margherita",
          category: "Mains",
          prices: [
            { channel: "takeaway", priceCents: 1060, vatPercent: 6 },
            { channel: "dine_in", priceCents: 1120, vatPercent: 12 },
          ],
          // 1 base (30) + 125 g cheese (200) = 230 cents.
          components: [
            { recipeId: ids.base!, qty: 1 },
            { ingredientId: ids.cheese!, qty: 125, unit: "g" },
          ],
        }),
      );
      const v = (await withCompany(db, "a", (s) =>
        getMenuItem(s, ids.pizza!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE }),
      ))!;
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

    it("shows each recipe's food cost % on the price with the highest VAT, for dishes that are just that recipe", async () => {
      // Pizza base costs 30 cents a serving. Only an item whose single part is the recipe counts.
      const none = await withCompany(db, "a", (s) => listRecipes(s, { withCosts: true, pricesIncludeTax: true }));
      expect(none.find((r) => r.id === ids.base)!.foodCostPercent).toBeNull();
      expect(none.find((r) => r.id === ids.base)!.foodCostWhy).toBe("mixed"); // an earlier dish in this file uses it with other parts
      const dish = await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), {
          name: "Plain base",
          prices: [
            { channel: "dine_in", priceCents: 112, vatPercent: 12 },
            { channel: "takeaway", priceCents: 106, vatPercent: 6 },
            { channel: "delivery", priceCents: 121, vatPercent: 21 },
          ],
          components: [{ recipeId: ids.base!, qty: 1 }],
        }),
      );
      // Delivery has the highest VAT: 121 gross is 100 net, so 30 / 100 = 30 %.
      const one = await withCompany(db, "a", (s) => listRecipes(s, { withCosts: true, pricesIncludeTax: true }));
      expect(one.find((r) => r.id === ids.base)!.foodCostPercent).toBeCloseTo(30, 9);
      // A second dish with the recipe twice over (net 100 for 2 servings): 60 %, the higher one wins.
      await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), {
          name: "Double base",
          prices: [{ channel: "dine_in", priceCents: 112, vatPercent: 12 }],
          components: [{ recipeId: ids.base!, qty: 2 }],
        }),
      );
      const two = await withCompany(db, "a", (s) => listRecipes(s, { withCosts: true, pricesIncludeTax: true }));
      expect(two.find((r) => r.id === ids.base)!.foodCostPercent).toBeCloseTo(60, 9);
      // Prices without tax are taken as they are; no cost permission, no figure.
      const net = await withCompany(db, "a", (s) => listRecipes(s, { withCosts: true, pricesIncludeTax: false }));
      expect(net.find((r) => r.id === ids.base)!.foodCostPercent).toBeCloseTo(((30 * 2) / 112) * 100, 9);
      const cook = await withCompany(db, "a", (s) => listRecipes(s, { withCosts: false }));
      expect(cook[0]).not.toHaveProperty("foodCostPercent");
      void dish;
    });

    it("takes part of a recipe by amount: 150 g of a stew that makes 2 kg in 8 servings is 0.6 servings", async () => {
      const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
      // 2 kg of beans = 3200 cents for 8 servings of 250 g: 400 cents a serving, 1.6 cents a gram.
      ids.beans = await a((s) => createIngredient(s, ctx(), { name: "Beans", pack: { priceCents: 1600, qty: 1, unit: "kg" } }));
      ids.stew = await a((s) =>
        saveRecipe(s, ctx(), {
          name: "Bean stew",
          servings: 8,
          yield: { qty: 2, unit: "kg" },
          lines: [{ ingredientId: ids.beans!, qty: 2, unit: "kg" }],
        }),
      );
      const prices = [{ channel: "dine_in" as const, priceCents: 1120, vatPercent: 12 }];
      const byAmount = await a((s) =>
        saveMenuItem(s, ctx(), { name: "Stew, small", prices, components: [{ recipeId: ids.stew!, qty: 150, unit: "g" }] }),
      );
      const view = (id: string) =>
        a((s) => getMenuItem(s, id, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE })).then((v) => v!);
      const small = await view(byAmount);
      // 150 g of 2000 g is 0.075 of the batch: 0.6 servings, 0.075 x 3200 = 240 cents.
      expect(small.components.map((c) => [c.name, c.qty, c.unit, c.servings, c.costCents])).toEqual([["Bean stew", 150, "g", 0.6, 240]]);
      expect(small.cost).toEqual({ cents: 240, incompleteComponents: 0 });
      // 240 of 1000 net: 24 %.
      expect(small.channels![0]!.foodCostPercent).toBeCloseTo(24, 9);
      // The same dish written as 0.6 servings costs the same, and a part by servings carries no "servings" of its own.
      const byServings = await a((s) =>
        saveMenuItem(s, ctx(), { name: "Stew, small (servings)", prices, components: [{ recipeId: ids.stew!, qty: 0.6 }] }),
      );
      const same = await view(byServings);
      expect(same.cost!.cents).toBeCloseTo(240, 9);
      expect(same.components[0]).toMatchObject({ qty: 0.6, unit: "serving" });
      expect(same.components[0]).not.toHaveProperty("servings");
      // Nutrition and allergens take the same share: both dishes say the same.
      expect(small.labels).toEqual(same.labels);
      // The recipe list shows the food cost % of a dish that is just this recipe: 400 x 0.6 / 1000 = 24 %.
      const list = await a((s) => listRecipes(s, { withCosts: true, pricesIncludeTax: true }));
      expect(list.find((r) => r.id === ids.stew)!.foodCostPercent).toBeCloseTo(24, 9);

      // Changing the amount keeps the part's row: 0.25 kg is one serving, 400 cents.
      await a((s) =>
        saveMenuItem(s, ctx(), { name: "Stew, small", prices, components: [{ recipeId: ids.stew!, qty: 0.25, unit: "kg" }] }, byAmount),
      );
      const bigger = await view(byAmount);
      expect(bigger.components.map((c) => [c.id, c.qty, c.unit, c.servings, c.costCents])).toEqual([
        [small.components[0]!.id, 0.25, "kg", 1, 400],
      ]);

      // An amount needs to know what the recipe makes, in a unit of the same kind.
      const save = (components: unknown) => a((s) => saveMenuItem(s, ctx(), { name: "No", prices, components: components as never }));
      await expect(save([{ recipeId: ids.stew!, qty: 2, unit: "bunch" }])).rejects.toThrow(/servings or a unit from the list/);
      await expect(save([{ recipeId: ids.stew!, qty: 200, unit: "ml" }])).rejects.toThrow(/makes a quantity in kg/);
      await expect(save([{ recipeId: ids.base!, qty: 100, unit: "g" }])).rejects.toThrow(/doesn't say how much it makes/);
    });

    it("flags components without a price and uses the item's own target", async () => {
      ids.salad = await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), {
          name: "Caprese",
          targetPercent: 20,
          prices: [{ channel: "dine_in", priceCents: 1120, vatPercent: 12 }],
          components: [
            { ingredientId: ids.cheese!, qty: 150, unit: "g" },
            { ingredientId: ids.basil!, qty: 5, unit: "g" },
          ],
        }),
      );
      const v = (await withCompany(db, "a", (s) =>
        getMenuItem(s, ids.salad!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE }),
      ))!;
      expect(v.cost).toEqual({ cents: 240, incompleteComponents: 1 });
      expect(v.components[1]!.problem).toBe("no_price");
      expect(v.components[0]!.incomplete).toBeUndefined();
      expect(v.channels![0]!.meetsTarget).toBe(false);
      expect(v.channels![0]!.suggestedNetCents).toBeCloseTo(1200, 9);
    });

    it("gives a cook the dish without any money, and other companies nothing", async () => {
      const v = await withCompany(db, "a", (s) =>
        getMenuItem(s, ids.pizza!, { withCosts: false, withPrices: false, pricesIncludeTax: true, settings: BE }),
      );
      expect(JSON.stringify(v)).not.toMatch(/cents|channels|"prices"|cost/i);
      const list = await withCompany(db, "a", (s) => listMenuItems(s, { withCosts: false, pricesIncludeTax: true, settings: BE }));
      expect(JSON.stringify(list)).not.toMatch(/cents|"main"/i);
      expect(
        await withCompany(db, "b", (s) =>
          getMenuItem(s, ids.pizza!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE }),
        ),
      ).toBeNull();
    });

    it("refuses bad input and deleting what a menu item uses", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(saveMenuItem(s, ctx(), { name: "pizza  Margherita", prices: [], components: [] })).rejects.toThrow(
          /already a menu item/,
        );
        await expect(
          saveMenuItem(s, ctx(), {
            name: "X",
            prices: [
              { channel: "dine_in", priceCents: 100, vatPercent: 12 },
              { channel: "dine_in", priceCents: 200, vatPercent: 12 },
            ],
            components: [],
          }),
        ).rejects.toThrow(/one price/);
        await expect(
          saveMenuItem(s, ctx(), { name: "X", prices: [{ channel: "dine_in", priceCents: 10.5, vatPercent: 12 }], components: [] }),
        ).rejects.toBeInstanceOf(InputError);
        await expect(
          saveMenuItem(s, ctx(), { name: "X", prices: [], components: [{ ingredientId: ids.cheese!, qty: 1, unit: "scoop" }] }),
        ).rejects.toThrow(/unit/);
        await expect(deleteRecipe(s, ctx(), ids.base!)).rejects.toThrow(/menu item/);
        await expect(deleteIngredient(s, ctx(), ids.cheese!)).rejects.toThrow(/The dish "Pizza margherita" still uses this ingredient/);
      });
    });

    it("undoes a whole save in one step", async () => {
      const c = ctx();
      await withCompany(db, "a", (s) =>
        saveMenuItem(
          s,
          c,
          {
            name: "Pizza margherita",
            prices: [{ channel: "dine_in", priceCents: 1500, vatPercent: 12 }],
            components: [{ recipeId: ids.base!, qty: 2 }],
          },
          ids.pizza,
        ),
      );
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), c.batchId));
      const v = (await withCompany(db, "a", (s) =>
        getMenuItem(s, ids.pizza!, { withCosts: true, withPrices: true, pricesIncludeTax: true, settings: BE }),
      ))!;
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

    it("writes only what changed when a menu item is saved again", async () => {
      const input = {
        name: "Cheese plate",
        prices: [
          { channel: "dine_in" as const, priceCents: 900, vatPercent: 12 },
          { channel: "takeaway" as const, priceCents: 800, vatPercent: 6 },
        ],
        components: [{ ingredientId: ids.cheese!, qty: 50, unit: "g" }],
      };
      const id = await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), input));
      const rowIds = () =>
        withCompany(db, "a", async (s) =>
          (
            await s.selectFrom("menu_item_prices").select(["id", "channel"]).where("menu_item_id", "=", id).orderBy("channel").execute()
          ).map((r) => r.id),
        );
      const before = await rowIds();
      const same = ctx();
      await withCompany(db, "a", (s) => saveMenuItem(s, same, input, id));
      // The same save writes nothing, and the rows keep their ids.
      await withCompany(db, "a", async (s) =>
        expect(await s.selectFrom("changes").select("id").where("batch_id", "=", same.batchId).execute()).toEqual([]),
      );
      expect(await rowIds()).toEqual(before);
      // One price changed, one removed: exactly those two rows are written.
      const edit = ctx();
      await withCompany(db, "a", (s) =>
        saveMenuItem(s, edit, { ...input, prices: [{ channel: "dine_in", priceCents: 950, vatPercent: 12 }] }, id),
      );
      await withCompany(db, "a", async (s) => {
        const rows = await s.selectFrom("changes").select(["entity", "op"]).where("batch_id", "=", edit.batchId).orderBy("seq").execute();
        expect(rows).toEqual([
          { entity: "menu_item_prices", op: "update" },
          { entity: "menu_item_prices", op: "delete" },
        ]);
      });
    });

    it("keeps what was set for a till when a menu item is saved again", async () => {
      const input = {
        name: "Gift card",
        prices: [{ channel: "dine_in" as const, priceCents: 2500, vatPercent: 0 }],
        components: [{ ingredientId: ids.cheese!, qty: 10, unit: "g" }],
      };
      const id = await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), input));
      await withCompany(db, "a", async (s) => {
        expect(
          await s
            .selectFrom("menu_items")
            .select(["product_code", "menu_group_id", "quantity_type", "open_price", "kind"])
            .where("id", "=", id)
            .executeTakeFirstOrThrow(),
        ).toEqual({ product_code: null, menu_group_id: null, quantity_type: "piece", open_price: 0, kind: "dish" });
        await s.insertInto("menu_groups", { id: "dep-1", code: "9", name: "Vouchers", archived_at: null, created_at: 1 }).execute();
        await s
          .updateTable("menu_items")
          .set({ product_code: "30001", menu_group_id: "dep-1", kind: "voucher_multi" })
          .where("id", "=", id)
          .execute();
        await s.updateTable("menu_item_prices").set({ vat_code: "X" }).where("menu_item_id", "=", id).execute();
        await s.updateTable("menu_item_components").set({ price_share_cents: 2500 }).where("menu_item_id", "=", id).execute();
      });

      await withCompany(db, "a", (s) => saveMenuItem(s, ctx(), { ...input, name: "Gift card 25" }, id));
      await withCompany(db, "a", async (s) => {
        expect(
          await s.selectFrom("menu_items").select(["product_code", "menu_group_id", "kind"]).where("id", "=", id).executeTakeFirstOrThrow(),
        ).toEqual({ product_code: "30001", menu_group_id: "dep-1", kind: "voucher_multi" });
        expect(
          (await s.selectFrom("menu_item_prices").select("vat_code").where("menu_item_id", "=", id).executeTakeFirstOrThrow()).vat_code,
        ).toBe("X");
        expect(
          (await s.selectFrom("menu_item_components").select("price_share_cents").where("menu_item_id", "=", id).executeTakeFirstOrThrow())
            .price_share_cents,
        ).toBe(2500);
      });

      // A new VAT rate or a different part no longer means the same, so the old value is dropped.
      await withCompany(db, "a", (s) =>
        saveMenuItem(
          s,
          ctx(),
          {
            name: "Gift card 25",
            prices: [{ channel: "dine_in", priceCents: 2500, vatPercent: 21 }],
            components: [{ ingredientId: ids.flour!, qty: 10, unit: "g" }],
          },
          id,
        ),
      );
      await withCompany(db, "a", async (s) => {
        expect(
          (await s.selectFrom("menu_item_prices").select("vat_code").where("menu_item_id", "=", id).executeTakeFirstOrThrow()).vat_code,
        ).toBeNull();
        expect(
          (await s.selectFrom("menu_item_components").select("price_share_cents").where("menu_item_id", "=", id).executeTakeFirstOrThrow())
            .price_share_cents,
        ).toBeNull();
      });

      // Two products never share a code; another company may use the same one.
      const other = await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), { name: "Gift card 50", prices: [], components: [{ ingredientId: ids.cheese!, qty: 10, unit: "g" }] }),
      );
      await expect(
        withCompany(db, "a", (s) => s.updateTable("menu_items").set({ product_code: "30001" }).where("id", "=", other).execute()),
      ).rejects.toThrow();
      await expect(
        withCompany(db, "a", (s) =>
          s
            .updateTable("menu_item_prices")
            .set({ vat_code: "Z" as never })
            .where("menu_item_id", "=", id)
            .execute(),
        ),
      ).rejects.toThrow();
    });
  });
}
