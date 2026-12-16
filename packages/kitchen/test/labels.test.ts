import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createGroup,
  createIngredient,
  getMenuItem,
  getRecipe,
  listIngredients,
  saveMenuItem,
  saveRecipe,
  updateIngredient,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `labels-${++n}`, now: 1_765_000_000_000 });
const settings = { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 } };

for (const target of TARGETS) {
  describe(`allergens and nutrition on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      let admin: Db;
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
      await withCompany(db, "a", async (s) => {
        ids.flour = await createIngredient(s, ctx(), {
          name: "Flour",
          allergens: { contains: ["gluten"], mayContain: ["sesame", "gluten"], diet: ["vegan"] },
          nutrition: { energyKcal: 350, fat: 1, saturates: 0.2, carbohydrate: 72, sugars: 1, protein: 10, salt: 0 },
        });
        ids.butter = await createIngredient(s, ctx(), {
          name: "Butter",
          allergens: { contains: ["milk"], mayContain: [], diet: ["vegetarian"] },
          nutrition: { energyKcal: 740, fat: 82, gramsPerMl: 0.91 },
        });
        ids.salt = await createIngredient(s, ctx(), { name: "Sea salt" });
        ids.oil = await createGroup(s, ctx(), { name: "Cooking oil", defaultIngredientId: ids.butter! });
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 4,
          lines: [
            { ingredientId: ids.flour!, qty: 400, unit: "g" },
            { groupId: ids.oil!, qty: 100, unit: "ml" },
            { ingredientId: ids.salt!, qty: 1, unit: "each" },
          ],
        });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("keeps what was checked, and shows it to cooks too", async () => {
      const list = await withCompany(db, "a", (s) => listIngredients(s, { withPrices: false }));
      expect(list.find((i) => i.id === ids.flour)).toMatchObject({
        allergens: { contains: ["gluten"], mayContain: ["sesame"], diet: ["vegetarian", "vegan"] },
        nutrition: { energyKcal: 350 },
      });
      expect(list.find((i) => i.id === ids.salt)).toMatchObject({ allergens: null, nutrition: null });
      await expect(
        withCompany(db, "a", (s) =>
          updateIngredient(s, ctx(), ids.salt!, { allergens: { contains: ["shellfish" as never], mayContain: [], diet: [] } }),
        ),
      ).rejects.toMatchObject({ field: "allergens.contains" });
      await expect(
        withCompany(db, "a", (s) => updateIngredient(s, ctx(), ids.salt!, { nutrition: { fat: 1, saturates: 5 } })),
      ).rejects.toMatchObject({ field: "nutrition.saturates" });
    });

    it("sums a recipe per serving and never calls an unchecked recipe free of anything", async () => {
      const r = await withCompany(db, "a", (s) => getRecipe(s, ids.dough!, { withCosts: false }));
      expect(r!.labels.allergens).toEqual({
        contains: ["gluten", "milk"],
        mayContain: ["sesame"],
        notChecked: ["Sea salt"],
        diet: { vegetarian: null, vegan: false },
      });
      // Per serving: (400 g flour 1400 kcal + 91 g butter 673.4 kcal) / 4.
      expect(r!.labels.nutrition!.values.energyKcal).toBeCloseTo((1400 + 673.4) / 4, 6);
      expect(r!.labels.nutrition!.partial).toContain("protein");
      expect(r!.labels.incomplete).toMatchObject([{ name: "Sea salt", recipe: false, allergens: true, nutrition: "data" }]);
      // Each line says what it lacks, for the marks on the folded ingredient list: only the salt lacks anything.
      expect(r!.lines.map((l) => [l.name, l.gaps])).toEqual([
        ["Flour", { allergens: false, nutrition: false }],
        ["Cooking oil", { allergens: false, nutrition: false }],
        ["Sea salt", { allergens: true, nutrition: true }],
      ]);

      const batch = ctx();
      await withCompany(db, "a", (s) =>
        updateIngredient(s, batch, ids.salt!, { allergens: { contains: [], mayContain: [], diet: ["vegan"] } }),
      );
      const after = await withCompany(db, "a", (s) => getRecipe(s, ids.dough!, { withCosts: false }));
      expect(after!.labels.allergens).toMatchObject({ notChecked: [], diet: { vegetarian: true, vegan: false } });
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), batch.batchId));
      expect((await withCompany(db, "a", (s) => getRecipe(s, ids.dough!, { withCosts: false })))!.labels.allergens.notChecked).toEqual([
        "Sea salt",
      ]);
    });

    it("gives a dish per portion", async () => {
      const id = await withCompany(db, "a", (s) =>
        saveMenuItem(s, ctx(), {
          name: "Flatbread",
          prices: [],
          components: [
            { recipeId: ids.dough!, qty: 2 },
            { ingredientId: ids.flour!, qty: 10, unit: "g" },
          ],
        }),
      );
      const m = await withCompany(db, "a", (s) =>
        getMenuItem(s, id, { withCosts: false, withPrices: false, pricesIncludeTax: true, settings }),
      );
      expect(m!.labels.allergens.contains).toEqual(["gluten", "milk"]);
      expect(m!.labels.nutrition!.values.energyKcal).toBeCloseTo(((1400 + 673.4) / 4) * 2 + 35, 6);
      // The dough has unchecked salt inside it, so the part that is the dough is marked; the flour by itself is not.
      expect(m!.components.map((c) => [c.name, c.gaps])).toEqual([
        ["Dough", { allergens: true, nutrition: true }],
        ["Flour", { allergens: false, nutrition: false }],
      ]);
    });
  });
}
