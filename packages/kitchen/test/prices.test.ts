import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createIngredient,
  menuCostTrend,
  priceAlerts,
  priceChanges,
  priceHistory,
  recipeCostTrend,
  saveMenuItem,
  saveRecipe,
  setAlertPercent,
  updateIngredient,
} from "../src/index.ts";

const DAY = 86_400_000;
const NOW = 1_765_000_000_000;
let n = 0;
const at = (daysAgo: number): ChangeContext => ({ userId: "u1", source: "app", batchId: `p-${++n}`, now: NOW - daysAgo * DAY });

for (const target of TARGETS) {
  describe(`price history on ${target.name}`, () => {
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
        ids.butter = await createIngredient(s, at(100), { name: "Butter", pack: { priceCents: 800, qty: 1, unit: "kg" } });
        ids.flour = await createIngredient(s, at(100), { name: "Flour", pack: { priceCents: 100, qty: 1, unit: "kg" } });
        ids.salt = await createIngredient(s, at(100), { name: "Salt", pack: { priceCents: 50, qty: 1, unit: "kg" } });
        ids.cake = await saveRecipe(s, at(100), {
          name: "Cake",
          servings: 10,
          lines: [
            { ingredientId: ids.butter!, qty: 500, unit: "g" },
            { ingredientId: ids.flour!, qty: 1, unit: "kg" },
          ],
        });
        ids.slice = await saveMenuItem(s, at(100), { name: "Cake slice", prices: [], components: [{ recipeId: ids.cake!, qty: 1 }] });
        await updateIngredient(s, at(60), ids.butter!, { pack: { priceCents: 900, qty: 1, unit: "kg" } });
        await updateIngredient(s, at(10), ids.butter!, { pack: { priceCents: 1000, qty: 1, unit: "kg" } });
        // Same price per kg in a bigger pack: no change in percent.
        await updateIngredient(s, at(5), ids.flour!, { pack: { priceCents: 2500, qty: 25, unit: "kg" } });
        await updateIngredient(s, at(3), ids.salt!, { pack: { priceCents: 52, qty: 1, unit: "kg" } });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("follows one ingredient's price from its first save", async () => {
      const h = await withCompany(db, "a", (s) => priceHistory(s, ids.butter!, NOW));
      expect(h.points.map((p) => [p.at, p.priceCents, p.unitPrice?.cents])).toEqual([
        [NOW - 100 * DAY, 800, 800],
        [NOW - 60 * DAY, 900, 900],
        [NOW - 10 * DAY, 1000, 1000],
      ]);
    });

    it("lists changes in a window by price per kg, and alerts on rises", async () => {
      const list = await withCompany(db, "a", (s) => priceChanges(s, { days: 30, now: NOW }));
      expect(list.map((c) => [c.name, c.from.priceCents, c.to.priceCents, c.percent])).toEqual([
        ["Butter", 900, 1000, 11.1111],
        ["Salt", 50, 52, 4],
        ["Flour", 100, 2500, 0],
      ]);
      const alerts = await withCompany(db, "a", (s) => priceAlerts(s, NOW));
      expect(alerts.ingredients.map((x) => x.name)).toEqual(["Butter"]);
      expect(alerts.recipes).toEqual([{ id: ids.cake, name: "Cake", ingredients: ["Butter"] }]);
      expect(alerts.menuItems).toEqual([{ id: ids.slice, name: "Cake slice", ingredients: ["Butter"] }]);
      await withCompany(db, "a", (s) => setAlertPercent(s, 3));
      expect((await withCompany(db, "a", (s) => priceAlerts(s, NOW))).ingredients.map((x) => x.name)).toEqual(["Butter", "Salt"]);
      await expect(withCompany(db, "a", (s) => setAlertPercent(s, 0))).rejects.toMatchObject({ field: "percent" });
    });

    it("re-costs recipes and dishes with the prices of each date", async () => {
      const t = await withCompany(db, "a", (s) => recipeCostTrend(s, ids.cake!, { days: 90, now: NOW }));
      // per serving: (500 g butter + 1 kg flour at 100) / 10
      expect(t.points.map((p) => p.cents)).toEqual([(400 + 100) / 10, (450 + 100) / 10, (500 + 100) / 10, 60]); // the last point is now
      expect(t.movers).toEqual([{ name: "Butter", changeCents: 10 }]);
      const m = await withCompany(db, "a", (s) => menuCostTrend(s, ids.slice!, { days: 30, now: NOW }));
      expect(m.points.map((p) => p.cents)).toEqual([55, 60, 60]);
    });

    it("re-costs a line in cups of something bought by the kilo, through what it weighs", async () => {
      await withCompany(db, "a", async (s) => {
        ids.sugar = await createIngredient(s, at(50), {
          name: "Sugar",
          pack: { priceCents: 200, qty: 1, unit: "kg" },
          nutrition: { gramsPerMl: 0.85 },
        });
        ids.syrup = await saveRecipe(s, at(50), { name: "Syrup", servings: 1, lines: [{ ingredientId: ids.sugar!, qty: 1, unit: "cup" }] });
        await updateIngredient(s, at(5), ids.sugar!, { pack: { priceCents: 400, qty: 1, unit: "kg" } });
      });
      const t = await withCompany(db, "a", (s) => recipeCostTrend(s, ids.syrup!, { days: 30, now: NOW }));
      // 1 cup = 236.588 ml x 0.85 g/ml = 201.0998 g: 40.22 cents at 200 a kilo, 80.44 at 400.
      expect(t.points.map((p) => [Math.round(p.cents! * 100) / 100, p.incomplete])).toEqual([
        [40.22, false],
        [80.44, false],
        [80.44, false],
      ]);
    });
  });
}
