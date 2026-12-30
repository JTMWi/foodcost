import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { businessDate, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, createVendor } from "@foodcost/kitchen";
import {
  cleanGroup,
  createLocation,
  getStock,
  inGroup,
  orderSuggestions,
  recordCount,
  recordUsage,
  setWasteReasons,
  stockValueReport,
  trackItem,
  wasteReport,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `groups-${++n}`, now: Date.now() });

// Stock is shown as two groups, "food" and "nonfood", that are only a view of ingredients.kind (nothing is stored).
describe("stock groups", () => {
  it("reads a group and refuses anything else", () => {
    expect(cleanGroup(undefined)).toBeNull();
    expect(cleanGroup("")).toBeNull();
    expect(cleanGroup("food")).toBe("food");
    expect(cleanGroup("nonfood")).toBe("nonfood");
    expect(() => cleanGroup("supply")).toThrow(/food or non-food/);
  });
  it("puts what the kitchen makes on the food side", () => {
    expect([inGroup("food", "food"), inGroup("prep", "food"), inGroup("supply", "food")]).toEqual([true, true, false]);
    expect([inGroup("food", "nonfood"), inGroup("prep", "nonfood"), inGroup("supply", "nonfood")]).toEqual([false, false, true]);
    expect([inGroup("supply", null), inGroup("food", undefined)]).toEqual([true, true]);
  });
});

for (const target of TARGETS) {
  describe(`stock groups on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const names = (xs: { name: string }[]) => xs.map((x) => x.name).sort();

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
        const vendor = await createVendor(s, ctx(), { name: "Shop" });
        // Oat milk and dish soap both cost 2 €/l; what is left tells the sides apart.
        ids.milk = await createIngredient(s, ctx(), { name: "Oat milk", vendorId: vendor, pack: { priceCents: 1200, qty: 6, unit: "l" } });
        ids.soap = await createIngredient(s, ctx(), {
          name: "Dish soap",
          kind: "supply",
          vendorId: vendor,
          pack: { priceCents: 1000, qty: 5, unit: "l" },
        });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.milkItem = await trackItem(s, ctx(), { ingredientId: ids.milk!, unit: "l", minQty: 10, locationIds: [ids.cooler!] });
        ids.soapItem = await trackItem(s, ctx(), { ingredientId: ids.soap!, unit: "l", minQty: 4, locationIds: [ids.cooler!] });
        await setWasteReasons(s, ["Spilled"]);
        await recordCount(s, { itemId: ids.milkItem!, locationId: ids.cooler!, qty: 6, userId: "u1" });
        await recordCount(s, { itemId: ids.soapItem!, locationId: ids.cooler!, qty: 1, userId: "u1" });
        await recordUsage(s, { kind: "wasted", ingredientId: ids.milk!, qty: 1, unit: "l", reason: "Spilled", userId: "u1" });
        await recordUsage(s, { kind: "wasted", ingredientId: ids.soap!, qty: 0.5, unit: "l", reason: "Spilled", userId: "u1" });
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("lists each side of the stock on its own, and everything without a group", async () => {
      expect(names((await a((s) => getStock(s))).items)).toEqual(["Dish soap", "Oat milk"]);
      expect(names((await a((s) => getStock(s, { group: "food" }))).items)).toEqual(["Oat milk"]);
      const non = await a((s) => getStock(s, { group: "nonfood", withValue: true }));
      expect(names(non.items)).toEqual(["Dish soap"]);
      // 0.5 l left at 2 €/l: the value only counts what is on this side.
      expect(non.valueCents).toBe(100);
    });

    it("values and counts what was thrown away per side", async () => {
      const all = await a((s) => stockValueReport(s));
      const food = await a((s) => stockValueReport(s, { group: "food" }));
      const non = await a((s) => stockValueReport(s, { group: "nonfood" }));
      expect([food.valueCents, non.valueCents]).toEqual([1000, 100]);
      expect(food.valueCents + non.valueCents).toBe(all.valueCents);
      expect(food.sites[0]!.locations[0]!.items.map((i) => i.name)).toEqual(["Oat milk"]);
      expect(non.sites[0]!.locations[0]!.items.map((i) => i.name)).toEqual(["Dish soap"]);

      // The site's own business day (it starts at 05:00 in Brussels), not the UTC date.
      const day = businessDate(Date.now(), "Europe/Brussels", 300);
      const waste = (group?: "food" | "nonfood") => a((s) => wasteReport(s, { from: day, to: day, group: group ?? null }));
      expect((await waste()).reasons[0]!.items.map((i) => i.name).sort()).toEqual(["Dish soap", "Oat milk"]);
      expect((await waste("food")).reasons[0]!.items.map((i) => i.name)).toEqual(["Oat milk"]);
      const w = await waste("nonfood");
      expect(w.reasons[0]!.items.map((i) => i.name)).toEqual(["Dish soap"]);
      expect(w.valueCents).toBe(100);
      // A throw-away of the other side is not counted as one here.
      expect(w.reasons[0]!.times).toBe(1); // 0.5 l at 2 €/l
    });

    it("suggests orders per side", async () => {
      const lines = async (group?: "food" | "nonfood") =>
        (await a((s) => orderSuggestions(s, { group: group ?? null }))).flatMap((g) => g.lines.map((l) => l.name)).sort();
      // Both are below their minimum (milk 5 of 10, soap 0.5 of 4).
      expect(await lines()).toEqual(["Dish soap", "Oat milk"]);
      expect(await lines("food")).toEqual(["Oat milk"]);
      expect(await lines("nonfood")).toEqual(["Dish soap"]);
    });
  });
}
