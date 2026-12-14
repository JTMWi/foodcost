import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveRecipe } from "@foodcost/kitchen";
import { createLocation, createPlan, finishPlan, getStock, moveStock, recordCount, recordUsage, trackItem } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `place-${++n}`, now: Date.now() });

/* A made recipe goes to a place like a delivery of an ingredient does: the one chosen, or its first; and it moves on like any item. */
for (const target of TARGETS) {
  describe(`where a made recipe is put, on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);
    const dough = async () => (await a((s) => getStock(s))).items.find((i) => i.id === ids.doughItem)!.levels;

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
        ids.freezer = await createLocation(s, ctx(), { name: "Freezer" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.cooler!] });
        await recordCount(s, { itemId: ids.flourItem!, locationId: ids.cooler!, qty: 100, userId: "u1" });
        // 4 kg of flour makes 5 kg of dough in 10 balls; the dough is kept in the cooler.
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 10,
          yield: { qty: 5, unit: "kg" },
          lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }],
        });
        ids.doughItem = await trackItem(s, ctx(), { recipeId: ids.dough!, unit: "kg", locationIds: [ids.cooler!] });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("puts it in the place chosen, also one it was not kept in yet, and in its first place when none is chosen", async () => {
      // 10 balls into the freezer: 5 kg there, nothing in the cooler.
      const frozen = await a((s) =>
        recordUsage(s, { kind: "made", recipeId: ids.dough!, qty: 10, locationId: ids.freezer!, userId: "u1" }),
      );
      expect(frozen.made).toMatchObject({ locationId: ids.freezer, qty: 5, unit: "kg" });
      expect(await dough()).toEqual({ [ids.cooler!]: 0, [ids.freezer!]: 5 });
      // 4 balls with no place named: 2 kg into the cooler, its first place.
      const plain = await a((s) => recordUsage(s, { kind: "made", recipeId: ids.dough!, qty: 4, userId: "u1" }));
      expect(plain.made).toMatchObject({ locationId: ids.cooler, qty: 2 });
      expect(await dough()).toEqual({ [ids.cooler!]: 2, [ids.freezer!]: 5 });
      await expect(
        a((s) => recordUsage(s, { kind: "made", recipeId: ids.dough!, qty: 1, locationId: "nowhere", userId: "u1" })),
      ).rejects.toMatchObject({ field: "locationId" });
    });

    it("puts a finished plan's batch in the place chosen", async () => {
      // 6 balls planned: 3 kg, recorded as prepped into the freezer. 5 + 3 = 8 kg there.
      const plan = await a((s) => createPlan(s, ctx(), { recipeId: ids.dough!, day: "2030-01-07", servings: 6 }));
      const out = await a((s) => finishPlan(s, ctx(), plan.id, { record: true, userId: "u1", locationId: ids.freezer! }));
      expect(out!.made).toMatchObject({ locationId: ids.freezer, qty: 3 });
      expect(await dough()).toEqual({ [ids.cooler!]: 2, [ids.freezer!]: 8 });
    });

    it("moves on to another place afterwards, like an ingredient", async () => {
      // 1.5 kg out of the freezer into the cooler: 6.5 and 3.5.
      await a((s) =>
        moveStock(s, { itemId: ids.doughItem!, fromLocationId: ids.freezer!, toLocationId: ids.cooler!, qty: 1.5, userId: "u1" }),
      );
      expect(await dough()).toEqual({ [ids.cooler!]: 3.5, [ids.freezer!]: 6.5 });
    });
  });
}
