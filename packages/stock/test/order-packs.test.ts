import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient } from "@foodcost/kitchen";
import { createLocation, createOrder, markOrdered, orderSuggestions, recordCount, trackItem } from "../src/index.ts";

/*
 * "What to order" proposes whole packs. A real pack of 1 (flour in 1 kg bags, counted in kg) is a pack like any
 * other; only an item with no pack at all is ordered loose, by the exact amount. Every number here is worked out by hand.
 */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `packs-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`whole packs in order suggestions on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const lines = async () => (await a((s) => orderSuggestions(s, { withPrices: true }))).flatMap((g) => g.lines);
    const line = async (name: string) => (await lines()).find((l) => l.name === name)!;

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
        ids.shelf = await createLocation(s, ctx(), { name: "Shelf" });
        // Flour: 1 kg bags at €1.20. Sugar: 5 kg bags at €4.00. Salt: nothing known about how it is bought.
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 120, qty: 1, unit: "kg" } });
        ids.sugar = await createIngredient(s, ctx(), { name: "Sugar", pack: { priceCents: 400, qty: 5, unit: "kg" } });
        ids.salt = await createIngredient(s, ctx(), { name: "Salt" });
        // Each is counted in kg, ordered when under 10, up to 10, and there is 6.6 kg on the shelf.
        for (const name of ["flour", "sugar", "salt"]) {
          const item = await trackItem(s, ctx(), {
            ingredientId: ids[name]!,
            unit: "kg",
            minQty: 10,
            parQty: 10,
            locationIds: [ids.shelf!],
          });
          await recordCount(s, { itemId: item, locationId: ids.shelf!, qty: 6.6, userId: "u1" });
        }
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("rounds a 1 kg bag up to whole bags: 3.4 kg needed is 4 bags, not 3.4", async () => {
      const flour = await line("Flour");
      expect([flour.need, flour.packs, flour.packLabel, flour.loose]).toEqual([3.4, 4, "1 kg", false]);
    });

    it("rounds a 5 kg bag up to one bag", async () => {
      const sugar = await line("Sugar");
      expect([sugar.need, sugar.packs, sugar.packLabel, sugar.loose]).toEqual([3.4, 1, "5 kg", false]);
    });

    it("keeps the exact amount for an item with no pack, and still lists it", async () => {
      const salt = await line("Salt");
      expect([salt.need, salt.packs, salt.packLabel, salt.loose, salt.packPriceCents]).toEqual([3.4, 3.4, "kg", true, null]);
    });

    it("adds up the money of the rounded packs: 4 bags at 120 c and 1 bag at 400 c make 880 c", async () => {
      const [group] = await a((s) => orderSuggestions(s, { withPrices: true }));
      // Salt has no price and adds nothing; flour alone is 4 x 120 = 480 c.
      expect((await line("Flour")).packs * 120).toBe(480);
      expect(group!.totalCents).toBe(880);
    });

    it("counts what is on order: with 2 kg coming, 1.4 kg is needed, so 2 bags", async () => {
      const id = await a((s) =>
        createOrder(s, { vendorId: null, lines: [{ ingredientId: ids.flour!, packs: 2, packQty: 1, packUnit: "kg" }], userId: "u1" }),
      );
      await a((s) => markOrdered(s, id, { userId: "u1" }));
      const flour = await line("Flour");
      expect([flour.onOrder, flour.need, flour.packs]).toEqual([2, 1.4, 2]);
    });
  });
}
