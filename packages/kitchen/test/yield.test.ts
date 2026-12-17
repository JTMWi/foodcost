import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, getRecipe, InputError, saveRecipe, updateIngredient } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `yield-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`weights and recipe yield on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const costs = async (id: string) => {
      const r = (await withCompany(db, "y", (s) => getRecipe(s, id, { withCosts: true })))!;
      return { total: r.totals!.totalCents, lines: r.lines.map((l) => l.costCents ?? l.problem), incomplete: r.totals!.incompleteLines };
    };

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "y",
          name: "y",
          slug: "y",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await withCompany(db, "y", async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 120, qty: 1, unit: "kg" } });
        ids.onion = await createIngredient(s, ctx(), {
          name: "Onion",
          pack: { priceCents: 450, qty: 5, unit: "kg" },
          nutrition: { gramsPerPiece: 150 },
        });
        ids.bones = await createIngredient(s, ctx(), { name: "Bones", pack: { priceCents: 300, qty: 1, unit: "kg" } });
      });
    }, 30_000);
    afterAll(() => close());

    it("costs spoons of flour bought by the kilo once the price list knows what flour weighs", async () => {
      const id = await withCompany(db, "y", (s) =>
        saveRecipe(s, ctx(), {
          name: "Roux",
          servings: 1,
          lines: [
            { ingredientId: ids.flour!, qty: 2, unit: "tbsp" },
            { ingredientId: ids.onion!, qty: 3, unit: "each" },
          ],
        }),
      );
      ids.roux = id;
      // Flour has no weight per ml yet: that line can't be costed, the onions can (3 x 150 g of a 5 kg bag at 4.50 = 40.5 cents).
      expect(await costs(id)).toEqual({ total: 40.5, lines: ["units_differ", 40.5], incomplete: 1 });
      await withCompany(db, "y", (s) => updateIngredient(s, ctx(), ids.flour!, { nutrition: { gramsPerMl: 0.53 } }));
      // 2 tbsp = 29.5736 ml x 0.53 = 15.674008 g of a 1 kg pack at 120 cents = 1.88088096 cents
      const after = await costs(id);
      expect(after.lines[0]).toBeCloseTo(1.88088096, 6);
      expect(after.total).toBeCloseTo(42.38088096, 6);
      expect(after.incomplete).toBe(0);
    });

    it("lets a recipe say how much it makes, and another use part of it by amount", async () => {
      await withCompany(db, "y", async (s) => {
        ids.stock = await saveRecipe(s, ctx(), {
          name: "Stock",
          servings: 10,
          yield: { qty: 2.5, unit: "l" },
          lines: [{ ingredientId: ids.bones!, qty: 2, unit: "kg" }],
        });
        ids.soup = await saveRecipe(s, ctx(), {
          name: "Soup",
          servings: 2,
          lines: [
            { subRecipeId: ids.stock!, qty: 200, unit: "ml" },
            { subRecipeId: ids.stock!, qty: 2 },
          ],
        });
      });
      const soup = (await withCompany(db, "y", (s) => getRecipe(s, ids.soup!, { withCosts: true })))!;
      expect((await withCompany(db, "y", (s) => getRecipe(s, ids.stock!, { withCosts: false })))!.yield).toEqual({ qty: 2.5, unit: "l" });
      expect(soup.lines.map((l) => [l.qty, l.unit])).toEqual([
        [200, "ml"],
        [2, "serving"],
      ]);
      // The batch costs 600 cents. 200 ml of 2.5 l = 48 cents; 2 of 10 servings = 120 cents.
      expect(soup.lines.map((l) => l.costCents)).toEqual([48, 120]);
      expect(soup.totals).toEqual({ totalCents: 168, incompleteLines: 0, perServingCents: 84 });
    });

    it("refuses an amount of a recipe that doesn't say how much it makes, or in another kind of unit", async () => {
      const save = (lines: Parameters<typeof saveRecipe>[2]["lines"]) =>
        withCompany(db, "y", (s) => saveRecipe(s, ctx(), { name: `T${++n}`, servings: 1, lines }));
      await expect(save([{ subRecipeId: ids.roux!, qty: 100, unit: "g" }])).rejects.toThrow(/Roux doesn't say how much it makes/);
      await expect(save([{ subRecipeId: ids.stock!, qty: 100, unit: "g" }])).rejects.toThrow(
        /Stock makes 2.5 l: choose a unit of that kind/,
      );
      await expect(save([{ subRecipeId: ids.stock!, qty: 1, unit: "handful" }])).rejects.toThrow(InputError);
      await expect(
        withCompany(db, "y", (s) => saveRecipe(s, ctx(), { name: "Bad", servings: 1, yield: { qty: 0, unit: "l" }, lines: [] })),
      ).rejects.toThrow(/how much the recipe makes/);
      await expect(
        withCompany(db, "y", (s) => saveRecipe(s, ctx(), { name: "Bad", servings: 1, yield: { qty: 1, unit: "bucket" }, lines: [] })),
      ).rejects.toThrow(/unit from the list/);
    });

    it("keeps what a recipe makes while another uses it by amount", async () => {
      const stock = { name: "Stock", servings: 10, lines: [{ ingredientId: ids.bones!, qty: 2, unit: "kg" }] };
      const update = (y: { qty: number; unit: string } | null | undefined) =>
        withCompany(db, "y", (s) => saveRecipe(s, ctx(), { ...stock, ...(y === undefined ? {} : { yield: y }) }, ids.stock));
      await expect(update(null)).rejects.toThrow(/Soup uses this recipe by quantity \(ml\)/);
      await expect(update({ qty: 3, unit: "kg" })).rejects.toThrow(/Soup uses this recipe by quantity/);
      // Another amount in the same kind of unit is fine: 200 ml of 5 l is 0.04 of 600 = 24 cents.
      await update({ qty: 5, unit: "l" });
      expect((await costs(ids.soup!)).lines[0]).toBe(24);
      // A save that doesn't mention it (an older app, the API) leaves it as it is.
      await update(undefined);
      expect((await withCompany(db, "y", (s) => getRecipe(s, ids.stock!, { withCosts: false })))!.yield).toEqual({ qty: 5, unit: "l" });
    });

    it("costs recipes without any of this exactly as before", async () => {
      const id = await withCompany(db, "y", (s) =>
        saveRecipe(s, ctx(), { name: "Plain", servings: 4, lines: [{ ingredientId: ids.bones!, qty: 500, unit: "g" }] }),
      );
      const r = (await withCompany(db, "y", (s) => getRecipe(s, id, { withCosts: true })))!;
      expect(r.yield).toBeNull();
      // 500 g of a 1 kg pack at 300 cents = 150 cents, 37.5 a serving
      expect(r.totals).toEqual({ totalCents: 150, incompleteLines: 0, perServingCents: 37.5 });
    });
  });
}
