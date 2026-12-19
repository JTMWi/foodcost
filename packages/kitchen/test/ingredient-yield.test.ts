import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recipeAmounts } from "@foodcost/costing";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, getRecipe, InputError, listIngredients, loadPriceBook, saveRecipe, updateIngredient } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `iy-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`the usual yield of an ingredient on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const view = async (id: string) => (await withCompany(db, "iy", (s) => getRecipe(s, id, { withCosts: true })))!;

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "iy",
          name: "iy",
          slug: "iy",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await withCompany(db, "iy", async (s) => {
        // 10 euros a kilo: 1 kg costs 1000 cents.
        ids.carrot = await createIngredient(s, ctx(), { name: "Carrot", pack: { priceCents: 1000, qty: 1, unit: "kg" } });
        ids.soup = await saveRecipe(s, ctx(), { name: "Soup", servings: 1, lines: [{ ingredientId: ids.carrot!, qty: 1, unit: "kg" }] });
        ids.stew = await saveRecipe(s, ctx(), {
          name: "Stew",
          servings: 1,
          lines: [{ ingredientId: ids.carrot!, qty: 1, unit: "kg", yieldPercent: 50 }],
        });
      });
    }, 30_000);
    afterAll(() => close());

    it("changes nothing while the ingredient has no yield", async () => {
      expect((await view(ids.soup!)).totals!.totalCents).toBe(1000);
      const line = (await view(ids.soup!)).lines[0]!;
      expect(line.yieldPercent).toBeNull();
      expect(line.usualYieldPercent).toBeNull();
    });

    it("costs a line with no yield of its own at the ingredient's, and lets a line's own yield win", async () => {
      await withCompany(db, "iy", (s) => updateIngredient(s, ctx(), ids.carrot!, { yieldPercent: 80 }));
      const soup = await view(ids.soup!);
      expect(soup.totals!.totalCents).toBeCloseTo(1250, 6); // 1000 / 0.8
      expect(soup.lines[0]!.yieldPercent).toBeNull(); // the line itself still says nothing
      expect(soup.lines[0]!.usualYieldPercent).toBe(80);
      const stew = await view(ids.stew!);
      expect(stew.totals!.totalCents).toBeCloseTo(2000, 6); // 1000 / 0.5, not 0.8
      expect(stew.lines[0]!.yieldPercent).toBe(50);
    });

    it("buys more for the same recipe in stock use, by the same rule", async () => {
      const book = await withCompany(db, "iy", (s) => loadPriceBook(s));
      const used = (id: string) => recipeAmounts(book, id, 1, []);
      expect(used(ids.soup!).amounts[0]!.qty).toBeCloseTo(1.25, 6);
      expect(used(ids.stew!).amounts[0]!.qty).toBeCloseTo(2, 6);
    });

    it("lists it, and takes it away again", async () => {
      const row = (await withCompany(db, "iy", (s) => listIngredients(s, { withPrices: true }))).find((i) => i.id === ids.carrot)!;
      expect(row.yieldPercent).toBe(80);
      await withCompany(db, "iy", (s) => updateIngredient(s, ctx(), ids.carrot!, { yieldPercent: null }));
      expect((await view(ids.soup!)).totals!.totalCents).toBe(1000);
    });

    it("refuses a yield outside 1 to 100", async () => {
      for (const bad of [0, -5, 101]) {
        await expect(withCompany(db, "iy", (s) => updateIngredient(s, ctx(), ids.carrot!, { yieldPercent: bad }))).rejects.toBeInstanceOf(
          InputError,
        );
      }
    });
  });
}
