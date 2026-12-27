import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient } from "@foodcost/kitchen";
import { createLocation, drinksIn, getStock, recordCount, trackItem, updateItem } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `stock-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`open bottles and kegs on ${target.name}`, () => {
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
        await admin.kysely
          .insertInto("sites")
          .values({
            id: `site-${c}`,
            company_id: c,
            name: "Main",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            archived_at: null,
            created_at: 1,
          })
          .execute();
      }
      await withCompany(db, "a", async (s) => {
        ids.gin = await createIngredient(s, ctx(), { name: "Gin" });
        ids.lager = await createIngredient(s, ctx(), { name: "Lager" });
        ids.cooler = await createLocation(s, ctx(), { name: "Back bar" });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("counts an open bottle as a share of a bottle and marks the place as an estimate until an exact count", async () => {
      await withCompany(db, "a", async (s) => {
        ids.ginItem = await trackItem(s, ctx(), {
          ingredientId: ids.gin!,
          unit: "cl",
          locationIds: [ids.cooler!],
          packName: "bottle",
          packSize: 70,
          servingSize: 4,
        });
        // Two whole bottles and one open bottle that looks half full.
        const r = await recordCount(s, { itemId: ids.ginItem!, locationId: ids.cooler!, qty: 0, packs: 2, open: 0.5, userId: "u1" });
        expect(r).toMatchObject({ qty: 175, counted: 175, estimated: true });
      });
      let gin = (await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.name === "Gin")!;
      expect([gin.total, gin.estimatedIn, gin.servingSize, gin.drinks]).toEqual([175, [ids.cooler], 4, 43]);
      const event = await withCompany(db, "a", (s) =>
        s.selectFrom("events").select("payload").where("type", "=", "stock.counted").executeTakeFirstOrThrow(),
      );
      expect(JSON.parse(event.payload)).toMatchObject({ after: 175, packs: 2, open: 0.5, estimated: true });
      // Counted again exactly (the bottle was poured out and weighed, or finished): no longer a guess.
      await withCompany(db, "a", (s) => recordCount(s, { itemId: ids.ginItem!, locationId: ids.cooler!, qty: 31, packs: 2, userId: "u1" }));
      gin = (await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.name === "Gin")!;
      expect([gin.total, gin.estimatedIn]).toEqual([171, []]);
    });

    it("works out the drinks left in a keg after what is lost to foam and dregs", async () => {
      await withCompany(db, "a", async (s) => {
        ids.kegItem = await trackItem(s, ctx(), {
          ingredientId: ids.lager!,
          unit: "l",
          locationIds: [ids.cooler!],
          packName: "keg",
          packSize: 30,
          servingSize: 0.25,
          lossPercent: 5,
        });
        // A keg and a half: one keg that is full, one about half empty by what the line has poured.
        await recordCount(s, { itemId: ids.kegItem!, locationId: ids.cooler!, qty: 0, packs: 1, open: 0.5, userId: "u1" });
      });
      const keg = (await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.name === "Lager")!;
      // 45 l, 5% lost: 42.75 l, 171 glasses of 25 cl.
      expect([keg.total, keg.lossPercent, keg.drinks, keg.estimatedIn]).toEqual([45, 5, 171, [ids.cooler]]);
      expect(drinksIn(0.75, 0.25, null)).toBe(3);
      expect(drinksIn(10, null, null)).toBeNull();
    });

    it("refuses what cannot be a count of an open pack, and a glass or loss that makes no sense", async () => {
      await withCompany(db, "a", async (s) => {
        const loose = await trackItem(s, ctx(), {
          ingredientId: (await createIngredient(s, ctx(), { name: "Tonic" })).toString(),
          unit: "cl",
          locationIds: [ids.cooler!],
        });
        await expect(recordCount(s, { itemId: loose, locationId: ids.cooler!, qty: 0, open: 0.5, userId: "u1" })).rejects.toThrow(
          /no pack size/,
        );
        await expect(recordCount(s, { itemId: ids.ginItem!, locationId: ids.cooler!, qty: 0, open: 1.5, userId: "u1" })).rejects.toThrow(
          /share from 0 to 1/,
        );
        await expect(recordCount(s, { itemId: ids.ginItem!, locationId: ids.cooler!, qty: 5, open: 0.5, userId: "u1" })).rejects.toThrow(
          /not both/,
        );
        await expect(updateItem(s, ctx(), ids.ginItem!, { servingSize: 0 })).rejects.toThrow(/more than 0/);
        await expect(updateItem(s, ctx(), ids.ginItem!, { lossPercent: 60 })).rejects.toThrow(/0 to 50/);
        // A loose estimate with no pack at all is allowed too.
        await recordCount(s, { itemId: loose, locationId: ids.cooler!, qty: 40, estimated: true, userId: "u1" });
        await updateItem(s, ctx(), ids.ginItem!, { servingSize: null });
      });
      const gin = (await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.name === "Gin")!;
      expect(gin.drinks).toBeNull();
    });
  });
}
