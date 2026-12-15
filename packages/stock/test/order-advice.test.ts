import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, createVendor, listVendors, updateVendor } from "@foodcost/kitchen";
import { createLocation, createOrder, getOrder, markOrdered, recordCount, trackItem, updateOrder } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `advice-${++n}`, now: Date.now() });

/* Supplier statistics, phase 3: what a supplier's delivery conditions say about a draft order. Amounts worked out by hand. */
for (const target of TARGETS) {
  describe(`order advice on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);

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
        // Metro: at least €50.00 an order, delivery €15.00, free from €150.00, on Tuesday and Friday.
        ids.metro = await createVendor(s, ctx(), {
          name: "Metro",
          minOrderCents: 5000,
          deliveryCostCents: 1500,
          freeDeliveryCents: 15000,
          deliveryDays: ["fri", "tue"],
          orderDeadline: "The day before, 14:00",
          paymentDays: 30,
        });
        ids.other = await createVendor(s, ctx(), { name: "Other" });
        const add = (name: string, priceCents: number | null, extra: object = {}, vendorId = ids.metro) =>
          createIngredient(s, ctx(), { name, vendorId, pack: { priceCents, qty: 1, unit: "kg" }, ...extra });
        ids.butter = await add("Butter", 4000);
        ids.flour = await add("Flour", 1200, { shelfLifeDays: 365 });
        ids.rice = await add("Rice", 900, { shelfLifeDays: 720 });
        ids.salt = await add("Salt", 100, { shelfLifeDays: 1800 });
        ids.cream = await add("Cream", 600, { shelfLifeDays: 10 }); // keeps too short to be offered
        ids.sugar = await add("Sugar", 300); // nothing known: not offered
        ids.noPrice = await add("Vanilla", null, { shelfLifeDays: 400 }); // no price: can't help reach an amount
        ids.elsewhere = await add("Pepper", 800, { shelfLifeDays: 900 }, ids.other); // another supplier
        ids.store = await createLocation(s, ctx(), { name: "Store" });
        // Salt: 2 of 10 kg there (a fifth). Sugar: 9 of 10 (nine tenths). Rice: 20 of 10, so not low.
        for (const [ingredient, have] of [
          ["salt", 2],
          ["sugar", 9],
          ["rice", 20],
        ] as const) {
          const item = await trackItem(s, ctx(), {
            ingredientId: ids[ingredient]!,
            unit: "kg",
            minQty: 5,
            parQty: 10,
            locationIds: [ids.store!],
          });
          await recordCount(s, { itemId: item, locationId: ids.store!, qty: have, userId: "u1" });
        }
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("keeps a supplier's conditions, weekdays in order, and refuses what is no amount or day", async () => {
      const metro = (await a((s) => listVendors(s))).find((v) => v.id === ids.metro)!;
      expect(metro.conditions).toEqual({
        minOrderCents: 5000,
        deliveryCostCents: 1500,
        freeDeliveryCents: 15000,
        deliveryDays: ["tue", "fri"],
        orderDeadline: "The day before, 14:00",
        orderDaysBefore: null,
        orderByTime: null,
        paymentDays: 30,
      });
      const other = (await a((s) => listVendors(s))).find((v) => v.id === ids.other)!;
      expect(other.conditions).toEqual({
        minOrderCents: null,
        deliveryCostCents: null,
        freeDeliveryCents: null,
        deliveryDays: [],
        orderDeadline: null,
        orderDaysBefore: null,
        orderByTime: null,
        paymentDays: null,
      });
      await expect(a((s) => updateVendor(s, ctx(), ids.metro!, { minOrderCents: -1 }))).rejects.toThrow(/minimum order is an amount/);
      await expect(a((s) => updateVendor(s, ctx(), ids.metro!, { deliveryDays: ["someday" as "mon"] }))).rejects.toThrow(/delivery days/);
      await expect(a((s) => updateVendor(s, ctx(), ids.metro!, { paymentDays: 1.5 }))).rejects.toThrow(/Days to pay/);
      // A change of the name alone leaves the conditions as they are.
      await a((s) => updateVendor(s, ctx(), ids.metro!, { name: "Metro" }));
      expect((await a((s) => listVendors(s))).find((v) => v.id === ids.metro)!.conditions.minOrderCents).toBe(5000);
    });

    it("says how far a draft is under the minimum and from free delivery, and what could be added", async () => {
      // One pack of butter: €40.00. €10.00 under the minimum of €50.00, €110.00 from free delivery at €150.00.
      ids.order = await a((s) => createOrder(s, { vendorId: ids.metro!, lines: [{ ingredientId: ids.butter!, packs: 1 }], userId: "u1" }));
      const o = await a((s) => getOrder(s, ids.order!, { withPrices: true }));
      expect(o.advice).toMatchObject({ totalCents: 4000, underMinimumCents: 1000, toFreeDeliveryCents: 11000 });
      // Low stock first, the emptiest first (salt at a fifth, sugar at nine tenths); then what keeps longest (rice 720 days, flour 365).
      expect(o.advice!.topUps.map((x) => [x.name, x.reason, x.packPriceCents, x.shelfLifeDays])).toEqual([
        ["Salt", "low", 100, 1800],
        ["Sugar", "low", 300, null],
        ["Rice", "keeps", 900, 720],
        ["Flour", "keeps", 1200, 365],
      ]);
      // Without prices there is no advice at all: it is all amounts.
      expect((await a((s) => getOrder(s, ids.order!))).advice).toBeUndefined();
    });

    it("drops each warning once its amount is reached, and offers nothing that is on the order or on its way", async () => {
      // Salt is ordered elsewhere: 8 kg on their way, so 10 of 10 and no longer low; it keeps 1800 days, so it is still offered for that.
      const sent = await a((s) => createOrder(s, { vendorId: ids.metro!, lines: [{ ingredientId: ids.salt!, packs: 8 }], userId: "u1" }));
      await a((s) => markOrdered(s, sent, { userId: "u1", via: "manual" }));
      // Two butter and one flour: 80.00 + 12.00 = €92.00. Over the minimum, €58.00 from free delivery.
      await a((s) =>
        updateOrder(s, ids.order!, {
          lines: [
            { ingredientId: ids.butter!, packs: 2 },
            { ingredientId: ids.flour!, packs: 1 },
          ],
        }),
      );
      let o = await a((s) => getOrder(s, ids.order!, { withPrices: true }));
      expect(o.advice).toMatchObject({ totalCents: 9200, underMinimumCents: null, toFreeDeliveryCents: 5800 });
      expect(o.advice!.topUps.map((x) => [x.name, x.reason])).toEqual([
        ["Sugar", "low"],
        ["Salt", "keeps"],
        ["Rice", "keeps"],
      ]);
      // Four butter: €160.00. Nothing to say, and nothing offered.
      await a((s) => updateOrder(s, ids.order!, { lines: [{ ingredientId: ids.butter!, packs: 4 }] }));
      o = await a((s) => getOrder(s, ids.order!, { withPrices: true }));
      expect(o.advice).toMatchObject({ totalCents: 16000, underMinimumCents: null, toFreeDeliveryCents: null, topUps: [] });
      // A supplier with no conditions: the advice says nothing; a sent order has none.
      const plain = await a((s) =>
        createOrder(s, { vendorId: ids.other!, lines: [{ ingredientId: ids.elsewhere!, packs: 1 }], userId: "u1" }),
      );
      expect((await a((s) => getOrder(s, plain, { withPrices: true }))).advice).toMatchObject({
        underMinimumCents: null,
        toFreeDeliveryCents: null,
        topUps: [],
      });
      expect((await a((s) => getOrder(s, sent, { withPrices: true }))).advice).toBeUndefined();
    });

    it("says by when a draft must go out once the supplier's deadline is in numbers", async () => {
      // In words only, the app cannot know: no deadline.
      expect((await a((s) => getOrder(s, ids.order!, { withPrices: true }))).advice!.deadline).toBeNull();
      await a((s) => updateVendor(s, ctx(), ids.metro!, { orderDaysBefore: 1, orderByTime: "14:00", orderDeadline: null }));
      const d = (await a((s) => getOrder(s, ids.order!, { withPrices: true }))).advice!.deadline!;
      // Metro delivers on Tuesday and Friday: the order is due the day before, a Monday or a Thursday, at 14:00.
      expect(d.time).toBe("14:00");
      expect(d.at).toBeGreaterThan(Date.now());
      expect([2, 5]).toContain(new Date(`${d.deliveryDay}T12:00:00Z`).getUTCDay());
      expect([1, 4]).toContain(new Date(`${d.orderDay}T12:00:00Z`).getUTCDay());
      await expect(a((s) => updateVendor(s, ctx(), ids.metro!, { orderByTime: "2 pm" }))).rejects.toThrow(/hours and minutes/);
      await expect(a((s) => updateVendor(s, ctx(), ids.metro!, { orderDaysBefore: 15 }))).rejects.toThrow(/0 to 14/);
    });
  });
}
