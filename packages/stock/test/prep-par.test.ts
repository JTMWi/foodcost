import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, saveRecipe } from "@foodcost/kitchen";
import { cancelPlan, createLocation, createPlan, listPlans, planUpToPar, recordCount, suggestPrepPlans, trackItem } from "../src/index.ts";

/* Making up to par: kept-ready recipes below their "order up to" amount get one plan for today that brings them back. */
let n = 0;
const NOW = Date.UTC(2026, 11, 14, 10, 0);

for (const target of TARGETS) {
  describe(`prep plans from par on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `par-${++n}`, now: NOW });
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);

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
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        // 4 kg of flour makes 5 kg of dough in 10 servings: one serving is 500 g.
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 10,
          yield: { qty: 5, unit: "kg" },
          lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }],
        });
        // Order up to 5 kg, minimum 2 kg.
        ids.item = await trackItem(s, ctx(), {
          recipeId: ids.dough!,
          unit: "kg",
          locationIds: [ids.cooler!],
          minQty: 2,
          parQty: 5,
        });
      });
    });
    afterAll(async () => close());

    it("suggests nothing while the stock is at or over the minimum", async () => {
      await a((s) => recordCount(s, { itemId: ids.item!, locationId: ids.cooler!, qty: 2.5, userId: "u1" }));
      expect(await a((s) => suggestPrepPlans(s, { now: NOW }))).toEqual([]);
    });

    it("suggests whole servings that bring it back to par, for today", async () => {
      await a((s) => recordCount(s, { itemId: ids.item!, locationId: ids.cooler!, qty: 1.2, userId: "u1" }));
      const list = await a((s) => suggestPrepPlans(s, { now: NOW }));
      // 5 - 1.2 = 3.8 kg, at 0.5 kg a serving: 8 servings (4 kg).
      expect(list).toMatchObject([{ recipeId: ids.dough, servings: 8, day: "2026-12-14", have: 1.2, par: 5, planned: 0 }]);
    });

    it("makes the plans once, because a plan counts as made", async () => {
      const made = await a((s) => planUpToPar(s, ctx()));
      expect(made).toHaveLength(1);
      const plans = await a((s) => listPlans(s, { open: true }));
      expect(plans.map((p) => [p.recipeName, p.servings, p.day])).toEqual([["Dough", 8, "2026-12-14"]]);
      expect(await a((s) => planUpToPar(s, ctx()))).toEqual([]);
      expect(await a((s) => listPlans(s, { open: true }))).toHaveLength(1);
    });

    it("counts what open plans will make, by hand or not", async () => {
      await a((s) => recordCount(s, { itemId: ids.item!, locationId: ids.cooler!, qty: 0, userId: "u1" }));
      // Nothing on the shelf, but 8 servings (4 kg) are planned: over the minimum already.
      expect(await a((s) => suggestPrepPlans(s, { now: NOW }))).toEqual([]);
      for (const p of await a((s) => listPlans(s, { open: true }))) await a((s) => cancelPlan(s, ctx(), p.id));
      await a((s) => createPlan(s, ctx(), { recipeId: ids.dough, day: "2026-12-15", servings: 2 }));
      // 1 kg planned and 0 on the shelf is under the minimum: 4 kg to par is 8 servings.
      expect(await a((s) => suggestPrepPlans(s, { now: NOW }))).toMatchObject([{ servings: 8, planned: 1 }]);
    });
  });
}
