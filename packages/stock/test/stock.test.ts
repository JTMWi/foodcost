import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, InputError } from "@foodcost/kitchen";
import {
  archiveLocation,
  createLocation,
  getStock,
  recordCount,
  renameLocation,
  stopTracking,
  trackItem,
  updateItem,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `stock-${++n}`, now: 1_765_000_000_000 });

for (const target of TARGETS) {
  describe(`stock on ${target.name}`, () => {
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
        ids.eggs = await createIngredient(s, ctx(), { name: "Eggs" });
        ids.milk = await createIngredient(s, ctx(), { name: "Oat milk" });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("sets up locations and items, and undoes a setup step", async () => {
      await withCompany(db, "a", async (s) => {
        ids.cooler = await createLocation(s, ctx(), { name: "Walk-in cooler" });
        ids.bar = await createLocation(s, ctx(), { name: "Bar" });
        await expect(createLocation(s, ctx(), { name: "walk-in  cooler" })).rejects.toThrow(/already a location/);
        ids.eggItem = await trackItem(s, ctx(), { ingredientId: ids.eggs!, unit: "each", minQty: 60, locationIds: [ids.cooler!] });
        ids.milkItem = await trackItem(s, ctx(), { ingredientId: ids.milk!, unit: "l", minQty: 12, locationIds: [ids.cooler!, ids.bar!] });
        await expect(trackItem(s, ctx(), { ingredientId: ids.eggs!, unit: "each", locationIds: [ids.cooler!] })).rejects.toThrow(/already/);
        await expect(trackItem(s, ctx(), { ingredientId: ids.milk!, unit: "bucket", locationIds: [ids.bar!] })).rejects.toBeInstanceOf(
          InputError,
        );
        const c = ctx();
        await renameLocation(s, c, ids.bar!, { name: "Coffee bar" });
        await undoBatch(s, ctx(), c.batchId);
      });
      const v = await withCompany(db, "a", (s) => getStock(s));
      expect(v.locations.map((l) => l.name)).toEqual(["Walk-in cooler", "Bar"]);
      expect(v.items.map((i) => [i.name, i.total, i.low])).toEqual([
        ["Eggs", 0, true],
        ["Oat milk", 0, true],
      ]);
    });

    it("records counts per location as events, and adds totals across locations", async () => {
      await withCompany(db, "a", async (s) => {
        await recordCount(s, { itemId: ids.milkItem!, locationId: ids.cooler!, qty: 8, userId: "u1", at: 1_765_000_000_000 });
        await recordCount(s, { itemId: ids.milkItem!, locationId: ids.bar!, qty: 5.5, userId: "u1", at: 1_765_000_000_000 });
        await recordCount(s, { itemId: ids.eggItem!, locationId: ids.cooler!, qty: 52, userId: "u2" });
        // A count in a new location adds it.
        await recordCount(s, { itemId: ids.eggItem!, locationId: ids.bar!, qty: 12, userId: "u2" });
        await expect(recordCount(s, { itemId: ids.eggItem!, locationId: ids.bar!, qty: -1, userId: "u2" })).rejects.toThrow(
          /number from 0 to/,
        );
      });
      const v = await withCompany(db, "a", (s) => getStock(s));
      const milk = v.items.find((i) => i.name === "Oat milk")!;
      expect(milk.levels).toEqual({ [ids.cooler!]: 8, [ids.bar!]: 5.5 });
      expect([milk.total, milk.low]).toEqual([13.5, false]);
      const eggs = v.items.find((i) => i.name === "Eggs")!;
      expect([eggs.total, eggs.low]).toEqual([64, false]);
      const events = await withCompany(db, "a", (s) =>
        s.selectFrom("events").select(["type", "payload", "business_date"]).where("type", "=", "stock.counted").execute(),
      );
      expect(events).toHaveLength(4);
      expect(JSON.parse(events[0]!.payload)).toMatchObject({ before: 0, after: 8, unit: "l" });
      expect(events[0]!.business_date).toBe("2025-12-06");
    });

    it("keeps other companies out and checks the minimum", async () => {
      await withCompany(db, "a", async (s) => {
        await updateItem(s, ctx(), ids.milkItem!, { minQty: 20 });
        await expect(updateItem(s, ctx(), ids.milkItem!, { step: 0 })).rejects.toThrow(/more than 0/);
      });
      expect((await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.name === "Oat milk")!.low).toBe(true);
      const other = await withCompany(db, "b", (s) => getStock(s));
      expect(other.items).toEqual([]);
      await expect(
        withCompany(db, "b", (s) => recordCount(s, { itemId: ids.milkItem!, locationId: ids.bar!, qty: 1, userId: "x" })),
      ).rejects.toThrow(/no longer/);
    });

    it("moves an item between places, stops a place only when it is empty, and brings both back", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(archiveLocation(s, ctx(), ids.bar!)).rejects.toThrow(
          "There is still stock in Bar (Eggs, Oat milk). Move it or count it as 0 first.",
        );
        ids.dry = await createLocation(s, ctx(), { name: "Dry store" });
        await expect(updateItem(s, ctx(), ids.milkItem!, { locationIds: [ids.cooler!] })).rejects.toThrow(
          "There is still some in Bar. Move it or count it as 0 first.",
        );
        await updateItem(s, ctx(), ids.eggItem!, { locationIds: [ids.cooler!, ids.bar!, ids.dry!] });
      });
      let v = await withCompany(db, "a", (s) => getStock(s));
      expect(v.items.find((i) => i.name === "Eggs")!.levels).toEqual({ [ids.cooler!]: 52, [ids.bar!]: 12, [ids.dry!]: 0 });

      // Dry store is empty, so it can go; undo brings it back, and so does adding it again by name.
      const c = ctx();
      await withCompany(db, "a", (s) => archiveLocation(s, c, ids.dry!));
      expect((await withCompany(db, "a", (s) => getStock(s))).locations.map((l) => l.name)).toEqual(["Walk-in cooler", "Bar"]);
      await withCompany(db, "a", (s) => undoBatch(s, ctx(), c.batchId));
      await withCompany(db, "a", (s) => archiveLocation(s, ctx(), ids.dry!));
      expect(await withCompany(db, "a", (s) => createLocation(s, ctx(), { name: "dry store" }))).toBe(ids.dry);

      // Stopping keeps the counts: tracking it again brings them back with the new settings.
      const stop = ctx();
      await withCompany(db, "a", (s) => stopTracking(s, stop, ids.eggItem!));
      v = await withCompany(db, "a", (s) => getStock(s));
      expect(v.items.map((i) => i.name)).toEqual(["Oat milk"]);
      await expect(withCompany(db, "a", (s) => stopTracking(s, ctx(), ids.eggItem!))).rejects.toThrow(/no longer/);
      await expect(withCompany(db, "a", (s) => updateItem(s, ctx(), ids.eggItem!, { minQty: 1 }))).rejects.toThrow(/no longer/);
      expect(
        await withCompany(db, "a", (s) =>
          trackItem(s, ctx(), { ingredientId: ids.eggs!, unit: "each", minQty: 30, locationIds: [ids.cooler!, ids.bar!] }),
        ),
      ).toBe(ids.eggItem);
      v = await withCompany(db, "a", (s) => getStock(s));
      expect(v.items.find((i) => i.name === "Eggs")).toMatchObject({ minQty: 30, levels: { [ids.cooler!]: 52, [ids.bar!]: 12 } });
    });
  });
}
