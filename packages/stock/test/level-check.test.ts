import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient } from "@foodcost/kitchen";
import { checkLevels, createLocation, getStock, moveStock, recordCount, recordUsage, trackItem } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `check-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`stock figures against their events on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const levels = async (item: string) => (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.levels;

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
      await a(async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", packQty: 1, packUnit: "kg", priceCents: 120 });
        ids.milk = await createIngredient(s, ctx(), { name: "Milk", packQty: 1, packUnit: "l", priceCents: 90 });
        ids.cellar = await createLocation(s, ctx(), { name: "Cellar" });
        ids.kitchen = await createLocation(s, ctx(), { name: "Kitchen" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.cellar!, ids.kitchen!] });
        ids.milkItem = await trackItem(s, ctx(), { ingredientId: ids.milk!, unit: "l", locationIds: [ids.cellar!] });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("finds nothing after counts, late counts, deliveries, waste, moves and use beyond what is there", async () => {
      const now = Date.now();
      // Nothing recorded yet: every place is at 0 and no event says otherwise.
      expect(await a((s) => checkLevels(s))).toEqual({ checked: 3, events: 0, differences: [] });

      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cellar!, qty: 10, userId: "u1", at: now - 600_000 }));
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.kitchen!, qty: 2, userId: "u1" }));
      await a((s) => recordCount(s, { itemId: ids.milkItem!, locationId: ids.cellar!, qty: 6, userId: "u1" }));
      await a((s) =>
        recordUsage(s, { kind: "received", ingredientId: ids.flour!, qty: 5, unit: "kg", locationId: ids.cellar!, userId: "u1" }),
      );
      await a((s) =>
        moveStock(s, { itemId: ids.flourItem!, fromLocationId: ids.cellar!, toLocationId: ids.kitchen!, qty: 3, userId: "u1" }),
      );
      // 2.5 kg thrown away from the kitchen (2 + 3 = 5 there): 2.5 left.
      await a((s) =>
        recordUsage(s, {
          kind: "wasted",
          ingredientId: ids.flour!,
          qty: 2500,
          unit: "g",
          locationId: ids.kitchen!,
          reason: "Spoiled",
          userId: "u1",
        }),
      );
      // More milk thrown away than there is: 6 l goes, 4 l is short, the level stops at 0.
      const short = await a((s) =>
        recordUsage(s, { kind: "wasted", ingredientId: ids.milk!, qty: 10, unit: "l", reason: "Spoiled", userId: "u1" }),
      );
      expect(short.short.map((x) => x.qty)).toEqual([4]);
      // A count made five minutes ago arrives now: 9 kg then, and since then 5 came in and 3 went to the kitchen.
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cellar!, qty: 9, userId: "u1", at: now - 300_000 }));
      // An older count of the kitchen arrives after a newer one: kept as history, changes nothing.
      const old = await a((s) =>
        recordCount(s, { itemId: ids.flourItem!, locationId: ids.kitchen!, qty: 40, userId: "u1", at: now - 900_000 }),
      );
      expect(old.superseded).toBe(true);
      // Training never touches stock.
      await a((s) =>
        recordUsage(s, { kind: "wasted", ingredientId: ids.flour!, qty: 1, unit: "kg", reason: "Spoiled", userId: "u1", training: true }),
      );

      expect(await levels("flourItem")).toEqual({ [ids.cellar!]: 11, [ids.kitchen!]: 2.5 });
      expect(await levels("milkItem")).toEqual({ [ids.cellar!]: 0 });
      const check = await a((s) => checkLevels(s));
      expect(check.differences).toEqual([]);
      expect(check.checked).toBe(3);
      // 5 counts, 1 delivery, 1 move, 2 wastes: the training one is not read.
      expect(check.events).toBe(9);
    });

    it("reports a figure that no longer matches its events, by how much, and one company never sees another's", async () => {
      // Someone changes a figure behind the app's back: 11 kg becomes 14.25 kg.
      await admin.kysely
        .updateTable("stock_levels")
        .set({ qty: 14.25 })
        .where("stock_item_id", "=", ids.flourItem!)
        .where("location_id", "=", ids.cellar!)
        .execute();
      const check = await a((s) => checkLevels(s));
      expect(check.differences).toEqual([
        {
          itemId: ids.flourItem,
          name: "Flour",
          unit: "kg",
          siteId: "site-a",
          site: "Main",
          locationId: ids.cellar,
          location: "Cellar",
          stored: 14.25,
          fromRecord: 11,
          difference: 3.25,
          archived: false,
        },
      ]);
      expect(await withCompany(db, "b", (s) => checkLevels(s))).toEqual({ checked: 0, events: 0, differences: [] });

      // Counting the item there puts it right: a count is where the figure starts again.
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cellar!, qty: 12, userId: "u1" }));
      expect((await a((s) => checkLevels(s))).differences).toEqual([]);
    });

    it("reports a figure that went missing while the events say something is there", async () => {
      await admin.kysely
        .deleteFrom("stock_levels")
        .where("stock_item_id", "=", ids.flourItem!)
        .where("location_id", "=", ids.kitchen!)
        .execute();
      const check = await a((s) => checkLevels(s));
      expect(check.differences.map((d) => [d.name, d.location, d.stored, d.fromRecord, d.difference])).toEqual([
        ["Flour", "Kitchen", null, 2.5, -2.5],
      ]);
    });
  });
}
