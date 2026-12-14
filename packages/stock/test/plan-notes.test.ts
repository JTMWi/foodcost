import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveRecipe } from "@foodcost/kitchen";
import {
  cancelPlan,
  createLocation,
  createOrder,
  createPlan,
  getOrder,
  listOrders,
  planNotes,
  recordCount,
  trackItem,
} from "../src/index.ts";

/* What planned production says that the suggested list cannot: ingredients not tracked at the site, a kept-ready recipe that is short,
   and a draft order made before the plans changed. */
let n = 0;
const NOW = Date.UTC(2026, 11, 14, 10, 0); // Monday 14 Dec 2026
const day = (offset: number) => new Date(Date.UTC(2026, 11, 14) + offset * 86_400_000).toISOString().slice(0, 10);

for (const target of TARGETS) {
  describe(`notes on planned production on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const ctx = (at = Date.now()): ChangeContext => ({ userId: "u1", source: "app", batchId: `notes-${++n}`, now: at });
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
        ids.salt = await createIngredient(s, ctx(), { name: "Salt", pack: { priceCents: 50, qty: 1, unit: "kg" } });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.cooler!] });
        // 4 kg of flour makes 5 kg of dough (10 balls). One kilo of dough is kept ready.
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 10,
          yield: { qty: 5, unit: "kg" },
          lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }],
        });
        ids.doughItem = await trackItem(s, ctx(), { recipeId: ids.dough!, unit: "kg", locationIds: [ids.cooler!] });
        await recordCount(s, { itemId: ids.doughItem!, locationId: ids.cooler!, qty: 1, userId: "u1" });
        // A pizza is 250 g of dough and 5 g of salt.
        ids.pizza = await saveRecipe(s, ctx(), {
          name: "Pizza",
          servings: 1,
          lines: [
            { subRecipeId: ids.dough!, qty: 250, unit: "g" },
            { ingredientId: ids.salt!, qty: 5, unit: "g" },
          ],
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

    it("says nothing when no plan is open", async () => {
      expect(await a((s) => planNotes(s, { now: NOW }))).toEqual({ notCounted: [], prepShort: [] });
    });

    it("lists what is not tracked here, and a recipe kept ready that falls short", async () => {
      ids.plan = (await a((s) => createPlan(s, ctx(), { recipeId: ids.pizza, day: day(1), servings: 8 }))).id;
      const notes = await a((s) => planNotes(s, { now: NOW }));
      // 8 pizzas take 40 g of salt, which nothing here keeps track of. The dough is tracked, so it is not "not counted".
      expect(notes.notCounted).toMatchObject([
        { name: "Salt", amounts: [{ qty: 40, unit: "g" }], plans: [{ recipeName: "Pizza", servings: 8 }] },
      ]);
      // 8 pizzas take 2 kg of dough; 1 kg is kept: 1 kg short. Its flour is not added to any list.
      expect(notes.prepShort).toMatchObject([{ name: "Dough", unit: "kg", have: 1, need: 2, short: 1 }]);
      // A plan outside the look-ahead says nothing.
      expect(await a((s) => planNotes(s, { now: NOW, lookAheadDays: 0 }))).toEqual({ notCounted: [], prepShort: [] });
      // Enough dough ready: no hint.
      await a((s) => recordCount(s, { itemId: ids.doughItem!, locationId: ids.cooler!, qty: 2, userId: "u1" }));
      expect((await a((s) => planNotes(s, { now: NOW }))).prepShort).toEqual([]);
    });

    it("marks a draft order whose plans changed after it was made", async () => {
      const id = await a((s) => createOrder(s, { vendorId: null, lines: [{ ingredientId: ids.flour!, packs: 1 }], userId: "u1" }));
      expect((await a((s) => getOrder(s, id))).plansChanged).toBe(false);
      expect((await a((s) => listOrders(s))).find((o) => o.id === id)?.plansChanged).toBe(false);
      await a((s) => cancelPlan(s, ctx(Date.now() + 10_000), ids.plan!));
      expect((await a((s) => getOrder(s, id))).plansChanged).toBe(true);
      expect((await a((s) => listOrders(s))).find((o) => o.id === id)?.plansChanged).toBe(true);
    });
  });
}
