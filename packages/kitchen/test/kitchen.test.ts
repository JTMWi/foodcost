import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listChanges, undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addBarcode,
  createGroup,
  createIngredient,
  createVendor,
  deleteIngredient,
  deleteRecipe,
  getRecipe,
  InputError,
  listVendors,
  saveRecipe,
  setGroupDefault,
  updateIngredient,
  updateVendor,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `batch-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`kitchen on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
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
        ids.vendor = await createVendor(s, ctx(), { name: "Metro" });
        ids.flour = await createIngredient(s, ctx(), {
          name: "Flour",
          vendorId: ids.vendor,
          pack: { priceCents: 3000, qty: 25, unit: "kg" },
        });
        ids.butter = await createIngredient(s, ctx(), { name: "Butter", pack: { priceCents: 420, qty: 1, unit: "kg" } });
        ids.tomatoes = await createGroup(s, ctx(), { name: "Tomato" });
        ids.roma = await createIngredient(s, ctx(), {
          name: "Tomato roma",
          groupId: ids.tomatoes,
          pack: { priceCents: 200, qty: 1, unit: "kg" },
        });
        await setGroupDefault(s, ctx(), ids.tomatoes, ids.roma);
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("costs a recipe from the price list, groups and sub-recipes", async () => {
      await withCompany(db, "a", async (s) => {
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 4,
          lines: [
            { ingredientId: ids.flour!, qty: 500, unit: "g" },
            { ingredientId: ids.butter!, qty: 100, unit: "g", yieldPercent: 80 },
          ],
        });
        ids.pie = await saveRecipe(s, ctx(), {
          name: "Pie",
          servings: 2,
          lines: [
            { subRecipeId: ids.dough!, qty: 2 },
            { groupId: ids.tomatoes!, qty: 500, unit: "g" },
          ],
        });
      });
      const pie = await withCompany(db, "a", (s) => getRecipe(s, ids.pie!, { withCosts: true }));
      // Dough: 60 + 52.5 = 112.5 cents for 4; pie: 2 servings (56.25) + 100 = 156.25.
      expect(pie!.totals!.totalCents).toBeCloseTo(156.25, 9);
      expect(pie!.totals!.perServingCents).toBeCloseTo(78.125, 9);
      expect(pie!.lines.map((l) => l.name)).toEqual(["Dough", "Tomato"]);
    });

    it("gives a cook the recipe without any money", async () => {
      const pie = await withCompany(db, "a", (s) => getRecipe(s, ids.pie!, { withCosts: false }));
      expect(JSON.stringify(pie)).not.toMatch(/cost|cents|totals/i);
    });

    it("refuses loops, unknown units and names that are taken", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(
          saveRecipe(s, ctx(), { name: "Dough", servings: 4, lines: [{ subRecipeId: ids.pie!, qty: 1 }] }, ids.dough),
        ).rejects.toThrow(/contain itself/);
        await expect(
          saveRecipe(s, ctx(), { name: "X", servings: 1, lines: [{ ingredientId: ids.flour!, qty: 1, unit: "handful" }] }),
        ).rejects.toBeInstanceOf(InputError);
        await expect(createIngredient(s, ctx(), { name: "  tomato " })).rejects.toThrow(/already/);
        await expect(createIngredient(s, ctx(), { name: "Salt", pack: { priceCents: -1, qty: 1, unit: "kg" } })).rejects.toThrow(/price/);
      });
    });

    it("keeps ingredients and recipes that are in use", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(deleteIngredient(s, ctx(), ids.flour!)).rejects.toThrow(/The recipe "Dough" still uses this ingredient/);
        await expect(deleteRecipe(s, ctx(), ids.dough!)).rejects.toThrow(/Another recipe/);
      });
    });

    it("deletes an unused ingredient, and undo brings it back", async () => {
      const c = ctx();
      const id = await withCompany(db, "a", (s) =>
        createIngredient(s, ctx(), { name: "Saffron", pack: { priceCents: 900, qty: 1, unit: "g" } }),
      );
      expect(await withCompany(db, "a", (s) => deleteIngredient(s, c, id))).toEqual({ archived: false });
      expect(
        await withCompany(db, "a", (s) => s.selectFrom("ingredients").select("id").where("id", "=", id).executeTakeFirst()),
      ).toBeUndefined();
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), c.batchId));
      expect(await withCompany(db, "a", (s) => s.selectFrom("ingredients").select("name").where("id", "=", id).executeTakeFirst())).toEqual(
        { name: "Saffron" },
      );
    });

    it("archives an ingredient that a barcode names, keeps its name taken, and undo brings it back", async () => {
      const id = await withCompany(db, "a", (s) => createIngredient(s, ctx(), { name: "Oat milk" }));
      await withCompany(db, "a", (s) => addBarcode(s, ctx(), { ingredientId: id, code: "5411188112709", label: null }));
      const c = ctx();
      expect(await withCompany(db, "a", (s) => deleteIngredient(s, c, id))).toEqual({ archived: true });
      const row = await withCompany(db, "a", (s) =>
        s.selectFrom("ingredients").select("archived_at").where("id", "=", id).executeTakeFirst(),
      );
      expect(row?.archived_at).not.toBeNull();
      await withCompany(db, "a", async (s) => {
        await expect(createIngredient(s, ctx(), { name: "oat milk" })).rejects.toThrow(/removed from the price list earlier/);
      });
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), c.batchId));
      const back = await withCompany(db, "a", (s) =>
        s.selectFrom("ingredients").select("archived_at").where("id", "=", id).executeTakeFirst(),
      );
      expect(back?.archived_at).toBeNull();
    });

    it("undoes a whole recipe save, lines included", async () => {
      const c = ctx();
      await withCompany(db, "a", (s) =>
        saveRecipe(s, c, { name: "Dough (big)", servings: 8, lines: [{ ingredientId: ids.flour!, qty: 1000, unit: "g" }] }, ids.dough),
      );
      const changed = await withCompany(db, "a", (s) => getRecipe(s, ids.dough!, { withCosts: false }));
      expect(changed).toMatchObject({ name: "Dough (big)", servings: 8 });
      expect(changed!.lines).toHaveLength(1);

      await withCompany(db, "a", (s) => undoBatch(s, ctx(), c.batchId));
      const back = await withCompany(db, "a", (s) => getRecipe(s, ids.dough!, { withCosts: true }));
      expect(back).toMatchObject({ name: "Dough", servings: 4 });
      expect(back!.lines.map((l) => [l.name, l.qty, l.yieldPercent])).toEqual([
        ["Flour", 500, null],
        ["Butter", 100, 80],
      ]);
      expect(back!.totals!.totalCents).toBeCloseTo(112.5, 9);
    });

    it("records price changes in history", async () => {
      await withCompany(db, "a", (s) => updateIngredient(s, ctx(), ids.butter!, { pack: { priceCents: 480, qty: 1, unit: "kg" } }));
      const list = await withCompany(db, "a", (s) => listChanges(s, { entity: "ingredients", entityId: ids.butter! }));
      expect(list[0]).toMatchObject({ op: "update", label: "Ingredient Butter" });
    });

    it("never shows one company's kitchen to another", async () => {
      expect(await withCompany(db, "b", (s) => getRecipe(s, ids.pie!, { withCosts: true }))).toBeNull();
      await withCompany(db, "b", async (s) => {
        await expect(
          saveRecipe(s, ctx(), { name: "Steal", servings: 1, lines: [{ ingredientId: ids.flour!, qty: 1, unit: "g" }] }),
        ).rejects.toThrow(/no longer exists/);
        // The same name is free in another company.
        await createIngredient(s, ctx(), { name: "Flour" });
      });
    });

    it("lists vendors with their ingredients, and archives one", async () => {
      await withCompany(db, "a", async (s) => {
        const list = await listVendors(s);
        expect(list).toEqual([
          {
            id: ids.vendor,
            name: "Metro",
            contact: null,
            orderEmail: null,
            notes: null,
            leadTimeDays: null,
            // Nothing is assumed about a supplier whose terms nobody typed.
            conditions: {
              minOrderCents: null,
              deliveryCostCents: null,
              freeDeliveryCents: null,
              deliveryDays: [],
              orderDeadline: null,
              orderDaysBefore: null,
              orderByTime: null,
              paymentDays: null,
            },
            archived: false,
            ingredients: 1,
            withoutPrice: 0,
          },
        ]);
        await updateVendor(s, ctx(), ids.vendor!, { contact: "orders@metro.example", archived: true });
        expect(await listVendors(s)).toEqual([]);
        expect((await listVendors(s, { includeArchived: true }))[0]).toMatchObject({ contact: "orders@metro.example", archived: true });
        await expect(updateVendor(s, ctx(), ids.vendor!, { name: " " })).rejects.toBeInstanceOf(InputError);
        await updateVendor(s, ctx(), ids.vendor!, { archived: false });
      });
      expect(await withCompany(db, "b", (s) => listVendors(s, { includeArchived: true }))).toEqual([]);
    });
  });
}
