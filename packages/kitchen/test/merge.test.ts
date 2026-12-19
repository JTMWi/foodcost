import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addBarcode,
  addPack,
  createIngredient,
  groupTogether,
  mergeIngredients,
  mergePreview,
  saveMenuItem,
  saveRecipe,
} from "../src/index.ts";
import { setDishAddons } from "../src/addons.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `merge-${++n}`, now: 1_765_000_000_000 });
const site = (id: string, name: string) => ({
  id,
  company_id: "m",
  name,
  time_zone: "Europe/Brussels",
  establishment_number: null,
  has_registered_till: 0,
  business_day_starts_minute: 300,
  archived_at: null,
  created_at: 1,
});

for (const target of TARGETS) {
  describe(`merging two ingredients on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "m",
          name: "m",
          slug: "m",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await admin.kysely
        .insertInto("sites")
        .values([site("s1", "Main"), site("s2", "Terrace")])
        .execute();
      await withCompany(db, "m", async (s) => {
        ids.keep = await createIngredient(s, ctx(), { name: "Crushed tomatoes" });
        ids.dup = await createIngredient(s, ctx(), { name: "Tomato, crushed" });
        ids.other = await createIngredient(s, ctx(), { name: "Basil" });
        ids.soap = await createIngredient(s, ctx(), { name: "Soap", kind: "supply" });
        ids.sauce = await saveRecipe(s, ctx(), {
          name: "Sauce",
          servings: 4,
          lines: [
            { ingredientId: ids.dup!, qty: 200, unit: "g" },
            { ingredientId: ids.other!, qty: 5, unit: "g" },
          ],
        });
        ids.dish = await saveMenuItem(s, ctx(), {
          name: "Tomatoes on toast",
          prices: [{ channel: "dine_in", priceCents: 800, vatPercent: 12 }],
          components: [{ ingredientId: ids.dup!, qty: 100, unit: "g" }],
        });
        await setDishAddons(s, ctx(), {
          menuItemId: ids.dish,
          addons: [{ name: "Extra tomato", ingredientId: ids.dup, qty: 30, unit: "g" }],
        });
        await addBarcode(s, ctx(), { ingredientId: ids.dup!, code: "5412345678908", label: null });
        await addPack(s, ctx(), { ingredientId: ids.dup!, qty: 5, unit: "kg", priceCents: 900 });
      });
      const row = (id: string, ingredientId: string, siteId: string) => ({
        id,
        company_id: "m",
        site_id: siteId,
        ingredient_id: ingredientId,
        unit: "g",
        min_qty: null,
        step: 1,
        pack_name: null,
        pack_size: null,
        par_qty: null,
        archived_at: null,
        created_at: 1,
      });
      await admin.kysely
        .insertInto("stock_items")
        .values(row("si-dup", ids.dup!, "s1"))
        .execute();
      await admin.kysely
        .insertInto("invoice_matches")
        .values({
          id: "im1",
          company_id: "m",
          vendor_key: "metro",
          description_key: "tomato crushed 400g",
          ingredient_id: ids.dup!,
          updated_at: 1,
        })
        .execute();
      await admin.kysely
        .insertInto("purchase_orders")
        .values({
          id: "po1",
          company_id: "m",
          site_id: "s1",
          vendor_id: null,
          vendor_name: "Metro",
          status: "draft",
          note: null,
          sent_via: null,
          created_at: 1,
          created_by: null,
          ordered_at: null,
          ordered_by: null,
          closed_at: null,
          closed_by: null,
          group_id: null,
        })
        .execute();
      await admin.kysely
        .insertInto("purchase_order_lines")
        .values({
          id: "pol1",
          company_id: "m",
          order_id: "po1",
          position: 0,
          ingredient_id: ids.dup!,
          name: "Tomato, crushed",
          sku: null,
          packs: 2,
          pack_qty: 400,
          pack_unit: "g",
          pack_price_cents: null,
          received_packs: 0,
        })
        .execute();
    }, 60_000);
    afterAll(() => close());

    it("says what would move and changes nothing", async () => {
      const p = await withCompany(db, "m", (s) => mergePreview(s, ids.keep, ids.dup));
      expect(p).toMatchObject({
        recipeLines: 1,
        recipes: 1,
        dishParts: 1,
        addons: 1,
        stockItems: 1,
        barcodes: 1,
        invoiceWordings: 1,
        packs: 1,
        orderLines: 1,
        stockClashes: [],
      });
      const still = await withCompany(db, "m", (s) =>
        s.selectFrom("recipe_lines").select("ingredient_id").where("ingredient_id", "=", ids.dup!).execute(),
      );
      expect(still).toHaveLength(1);
    });

    it("refuses nonsense pairs", async () => {
      await withCompany(db, "m", async (s) => {
        await expect(mergeIngredients(s, ctx(), { keepId: ids.keep, removeId: ids.keep })).rejects.toThrow(/two different/);
        await expect(mergeIngredients(s, ctx(), { keepId: ids.keep, removeId: ids.soap })).rejects.toThrow(/supplies/);
        await expect(mergeIngredients(s, ctx(), { keepId: ids.keep, removeId: "nope" })).rejects.toThrow(/no longer exists/);
      });
    });

    it("moves everything, archives the other one, and one undo puts it all back", async () => {
      const c = ctx();
      await withCompany(db, "m", (s) => mergeIngredients(s, c, { keepId: ids.keep, removeId: ids.dup }));
      const left = async () =>
        withCompany(db, "m", async (s) => {
          const count = async (
            t:
              | "recipe_lines"
              | "menu_item_components"
              | "barcodes"
              | "invoice_matches"
              | "ingredient_packs"
              | "purchase_order_lines"
              | "stock_items",
          ) => [
            (await s.selectFrom(t).select("id").where("ingredient_id", "=", ids.dup!).execute()).length,
            (await s.selectFrom(t).select("id").where("ingredient_id", "=", ids.keep!).execute()).length,
          ];
          const dish = await s.selectFrom("menu_items").select("addons").where("id", "=", ids.dish!).executeTakeFirstOrThrow();
          const gone = await s.selectFrom("ingredients").select("archived_at").where("id", "=", ids.dup!).executeTakeFirstOrThrow();
          return {
            lines: await count("recipe_lines"),
            parts: await count("menu_item_components"),
            codes: await count("barcodes"),
            words: await count("invoice_matches"),
            packs: await count("ingredient_packs"),
            orders: await count("purchase_order_lines"),
            stock: await count("stock_items"),
            addonOnKeep: String(dish.addons).includes(ids.keep!),
            addonOnDup: String(dish.addons).includes(ids.dup!),
            archived: gone.archived_at != null,
          };
        });
      expect(await left()).toEqual({
        lines: [0, 1],
        parts: [0, 1],
        codes: [0, 1],
        words: [0, 1],
        packs: [0, 1],
        orders: [0, 1],
        stock: [0, 1],
        addonOnKeep: true,
        addonOnDup: false,
        archived: true,
      });
      await withCompany(db, "m", (s) => undoBatch(s, ctx(), c.batchId));
      expect(await left()).toEqual({
        lines: [1, 0],
        parts: [1, 0],
        codes: [1, 0],
        words: [1, 0],
        packs: [1, 0],
        orders: [1, 0],
        stock: [1, 0],
        addonOnKeep: false,
        addonOnDup: true,
        archived: false,
      });
    });

    it("refuses while both are counted at one site, and lets the one counted elsewhere move", async () => {
      await admin.kysely
        .insertInto("stock_items")
        .values({
          id: "si-keep",
          company_id: "m",
          site_id: "s1",
          ingredient_id: ids.keep!,
          unit: "g",
          min_qty: null,
          step: 1,
          pack_name: null,
          pack_size: null,
          par_qty: null,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await withCompany(db, "m", async (s) => {
        expect((await mergePreview(s, ids.keep, ids.dup)).stockClashes).toEqual(["Main"]);
        await expect(mergeIngredients(s, ctx(), { keepId: ids.keep, removeId: ids.dup })).rejects.toThrow(/counted at Main/);
      });
      await admin.kysely.deleteFrom("stock_items").where("id", "=", "si-keep").execute();
    });

    it("hands the group over to the kept ingredient", async () => {
      await withCompany(db, "m", async (s) => {
        const a = await createIngredient(s, ctx(), { name: "Flour A" });
        const b = await createIngredient(s, ctx(), { name: "Flour B" });
        const g = await groupTogether(s, ctx(), { name: "Flour", ingredientIds: [b, a] });
        const c = await createIngredient(s, ctx(), { name: "Plain flour" });
        await mergeIngredients(s, ctx(), { keepId: c, removeId: b });
        const group = await s.selectFrom("ingredient_groups").select("default_ingredient_id").where("id", "=", g).executeTakeFirstOrThrow();
        expect(group.default_ingredient_id).toBe(c);
        const joined = await s.selectFrom("ingredients").select("group_id").where("id", "=", c).executeTakeFirstOrThrow();
        expect(joined.group_id).toBe(g);
      });
    });
  });
}
