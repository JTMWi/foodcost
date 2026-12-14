import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { addPack, createIngredient, createVendor, deleteIngredient, deletePack, listPacks, toCsv } from "@foodcost/kitchen";
import {
  cancelOrder,
  createLocation,
  createOrder,
  getOrder,
  getStock,
  listOrders,
  markOrdered,
  orderSuggestions,
  orderTable,
  receiveOrder,
  recordCount,
  trackItem,
  updateItem,
  updateOrder,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `orders-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`ordering on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const total = async (item: string) => (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.total;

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
        ids.dairy = await createVendor(s, ctx(), { name: "Dairy Co" });
        // Oat milk: a case of 6 l for €12.00 from Dairy Co. Rice: 5 kg for €10.00, no supplier set. Lemons: no price, bought by the crate of 12.
        ids.milk = await createIngredient(s, ctx(), {
          name: "Oat milk",
          vendorId: ids.dairy,
          sku: "OM-6",
          pack: { priceCents: 1200, qty: 6, unit: "l" },
        });
        ids.rice = await createIngredient(s, ctx(), { name: "Rice", pack: { priceCents: 1000, qty: 5, unit: "kg" } });
        ids.lemons = await createIngredient(s, ctx(), { name: "Lemons", vendorId: ids.dairy });
        ids.eggs = await createIngredient(s, ctx(), { name: "Eggs" });
        ids.cooler = await createLocation(s, ctx(), { name: "Cooler" });
        ids.milkItem = await trackItem(s, ctx(), {
          ingredientId: ids.milk!,
          unit: "l",
          minQty: 15,
          parQty: 20,
          locationIds: [ids.cooler!],
        });
        ids.riceItem = await trackItem(s, ctx(), { ingredientId: ids.rice!, unit: "g", minQty: 5000, locationIds: [ids.cooler!] });
        ids.lemonItem = await trackItem(s, ctx(), {
          ingredientId: ids.lemons!,
          unit: "each",
          minQty: 24,
          packName: "crate",
          packSize: 12,
          locationIds: [ids.cooler!],
        });
        ids.eggItem = await trackItem(s, ctx(), { ingredientId: ids.eggs!, unit: "each", locationIds: [ids.cooler!] });
        for (const [item, qty] of [
          ["milkItem", 13],
          ["riceItem", 2000],
          ["lemonItem", 5],
          ["eggItem", 3],
        ] as const) {
          await recordCount(s, { itemId: ids[item]!, locationId: ids.cooler!, qty, userId: "u1" });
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

    it("suggests whole packs per supplier, up to the par level", async () => {
      await expect(
        a((s) => trackItem(s, ctx(), { ingredientId: ids.eggs!, unit: "each", minQty: 10, parQty: 5, locationIds: [ids.cooler!] })),
      ).rejects.toThrow();
      await expect(a((s) => updateItem(s, ctx(), ids.milkItem!, { parQty: 10 }))).rejects.toThrow(/at least the minimum/);
      const s = await a((sc) => orderSuggestions(sc, { withPrices: true }));
      // Milk: 20 - 13 = 7 l needed, cases of 6 → 2 cases. Lemons: 24 - 5 = 19 → 2 crates (no par: up to the minimum).
      // Rice: 5000 - 2000 = 3000 g → one 5 kg bag, under "no supplier". Eggs have no minimum.
      expect(
        s.map((g) => [g.vendorName, g.totalCents, g.lines.map((l) => [l.name, l.need, l.packs, l.packLabel, l.packPriceCents])]),
      ).toEqual([
        [
          "Dairy Co",
          2400,
          [
            ["Lemons", 19, 2, "crate of 12 each", null],
            ["Oat milk", 7, 2, "6 l", 1200],
          ],
        ],
        ["", 1000, [["Rice", 3000, 1, "5 kg", 1000]]],
      ]);
      const cook = await a((sc) => orderSuggestions(sc));
      expect(JSON.stringify(cook)).not.toMatch(/cents/i);
    });

    it("rounds up to whole packs even for a pack of 1, and keeps the exact amount only where no pack is known", async () => {
      // Hand-worked: up to 10 kg, 6.6 kg on the shelf, so 3.4 kg are needed.
      await a(async (s) => {
        ids.bag1 = await createIngredient(s, ctx(), { name: "Flour 1kg", pack: { priceCents: 120, qty: 1, unit: "kg" } });
        ids.bag5 = await createIngredient(s, ctx(), { name: "Sugar 5kg", pack: { priceCents: 500, qty: 5, unit: "kg" } });
        ids.noPack = await createIngredient(s, ctx(), { name: "Saffron-free salt" });
        for (const [key, ing] of [
          ["bag1Item", ids.bag1],
          ["bag5Item", ids.bag5],
          ["noPackItem", ids.noPack],
        ] as const) {
          ids[key] = await trackItem(s, ctx(), { ingredientId: ing!, unit: "kg", minQty: 10, parQty: 10, locationIds: [ids.cooler!] });
          await recordCount(s, { itemId: ids[key]!, locationId: ids.cooler!, qty: 6.6, userId: "u1" });
        }
      });
      const lines = async () => (await a((sc) => orderSuggestions(sc, { withPrices: true }))).flatMap((g) => g.lines);
      const of = async (name: string) => (await lines()).find((l) => l.name === name)!;
      expect(await of("Flour 1kg")).toMatchObject({ need: 3.4, packs: 4, packPriceCents: 120 }); // 4 bags, 480 c
      expect(await of("Sugar 5kg")).toMatchObject({ need: 3.4, packs: 1 });
      expect(await of("Saffron-free salt")).toMatchObject({ need: 3.4, packs: 3.4, packLabel: "kg" }); // loose
      const total = (await a((sc) => orderSuggestions(sc, { withPrices: true }))).find((g) => g.lines.some((l) => l.name === "Flour 1kg"))!;
      expect(total.totalCents).toBe(480 + 500 + 1000); // flour 4 x 120, sugar 1 x 500, and the rice already in this group
      // 2 kg of the flour already on its way: 1.4 kg still needed, so 2 bags.
      const order = await a((sc) => createOrder(sc, { userId: "u1", lines: [{ ingredientId: ids.bag1!, packs: 2 }] }));
      await a((sc) => markOrdered(sc, order, { userId: "u1" }));
      expect(await of("Flour 1kg")).toMatchObject({ onOrder: 2, need: 1.4, packs: 2 });
      // Taken back out so the orders of the next test start empty.
      await a(async (sc) => {
        await sc.deleteFrom("purchase_order_lines").where("order_id", "=", order).execute();
        await sc.deleteFrom("purchase_orders").where("id", "=", order).execute();
      });
    });

    it("takes an order from draft to sent to received, also in parts, and never receives a delivery twice", async () => {
      const milk = (await a((s) => orderSuggestions(s)))[0]!.lines.find((l) => l.name === "Oat milk")!;
      const id = await a((s) =>
        createOrder(s, {
          vendorId: ids.dairy,
          lines: [{ ingredientId: milk.ingredientId, packs: milk.packs, packQty: milk.packQty, packUnit: milk.packUnit }],
          userId: "u1",
        }),
      );
      await a((s) => updateOrder(s, id, { note: "Before Friday", lines: [{ ingredientId: ids.milk!, packs: 3 }] }));
      let o = await a((s) => getOrder(s, id, { withPrices: true }));
      expect([o.status, o.vendorName, o.note, o.totalCents, o.lines.map((l) => [l.name, l.sku, l.packs, l.packQty, l.packUnit])]).toEqual([
        "draft",
        "Dairy Co",
        "Before Friday",
        3600,
        [["Oat milk", "OM-6", 3, 6, "l"]],
      ]);
      await expect(a((s) => receiveOrder(s, id, { lines: [{ lineId: o.lines[0]!.id, packs: 1 }], userId: "u1" }))).rejects.toThrow(
        /sent first/,
      );
      await a((s) => markOrdered(s, id, { userId: "u1" }));
      await expect(a((s) => updateOrder(s, id, { lines: [{ ingredientId: ids.milk!, packs: 1 }] }))).rejects.toThrow(/can't be changed/);
      // 18 l on order: milk is no longer suggested.
      expect((await a((s) => orderSuggestions(s))).flatMap((g) => g.lines.map((l) => l.name))).not.toContain("Oat milk");

      const receiptId = crypto.randomUUID();
      const part = await a((s) => receiveOrder(s, id, { lines: [{ lineId: o.lines[0]!.id, packs: 1 }], receiptId, userId: "u2" }));
      expect([part.order.status, part.order.lines[0]!.receivedPacks, part.duplicate]).toEqual(["ordered", 1, false]);
      expect(await total("milkItem")).toBe(19);
      const again = await a((s) => receiveOrder(s, id, { lines: [{ lineId: o.lines[0]!.id, packs: 1 }], receiptId, userId: "u2" }));
      expect([again.duplicate, again.order.lines[0]!.receivedPacks]).toEqual([true, 1]);
      expect(await total("milkItem")).toBe(19);
      await expect(a((s) => cancelOrder(s, id, { userId: "u1" }))).rejects.toThrow(/Close it instead/);

      // The rest isn't coming: close it. Milk is at 19, above the minimum of 15.
      o = (await a((s) => receiveOrder(s, id, { lines: [], close: true, userId: "u1" }))).order;
      expect([o.status, o.closedBy]).toEqual(["received", "u1"]);
      expect((await a((s) => orderSuggestions(s))).flatMap((g) => g.lines.map((l) => l.name))).not.toContain("Oat milk");
      await expect(a((s) => receiveOrder(s, id, { lines: [], userId: "u1" }))).rejects.toThrow(/already closed/);

      const draft = await a((s) => createOrder(s, { lines: [{ ingredientId: ids.rice!, packs: 1 }], userId: "u1" }));
      await a((s) => cancelOrder(s, draft, { userId: "u1" }));
      expect((await a((s) => listOrders(s))).map((x) => [x.vendorName, x.status])).toEqual([
        ["", "cancelled"],
        ["Dairy Co", "received"],
      ]);
      await expect(withCompany(db, "b", (s) => getOrder(s, id))).rejects.toThrow(/doesn't exist/);
      expect(await withCompany(db, "b", (s) => listOrders(s))).toEqual([]);

      const csv = toCsv(orderTable(await a((s) => getOrder(s, id, { withPrices: true })))).split("\r\n");
      expect(csv.slice(0, 2)).toEqual(["﻿Article number,Item,Packs,Pack,Price per pack,Total", "OM-6,Oat milk,3,6 l,12,36"]);
      expect(toCsv(orderTable(await a((s) => getOrder(s, id)))).split("\r\n")[0]).toBe("﻿Article number,Item,Packs,Pack");
    });

    it("receives a whole order in one go and closes it", async () => {
      const id = await a((s) =>
        createOrder(s, {
          vendorId: ids.dairy,
          lines: [{ ingredientId: ids.lemons!, packs: 2, packQty: 12, packUnit: "each" }],
          userId: "u1",
        }),
      );
      await a((s) => markOrdered(s, id, { userId: "u1" }));
      const o = await a((s) => getOrder(s, id));
      const r = await a((s) => receiveOrder(s, id, { lines: [{ lineId: o.lines[0]!.id, packs: 2 }], userId: "u1" }));
      expect([r.order.status, r.notInStock]).toEqual(["received", []]);
      expect(await total("lemonItem")).toBe(29);
    });

    it("never ends up both cancelled and received when both happen at once", async () => {
      const id = await a((s) =>
        createOrder(s, {
          vendorId: ids.dairy,
          lines: [{ ingredientId: ids.lemons!, packs: 1, packQty: 12, packUnit: "each" }],
          userId: "u1",
        }),
      );
      await a((s) => markOrdered(s, id, { userId: "u1" }));
      const o = await a((s) => getOrder(s, id));
      const before = await total("lemonItem");
      const [received, cancelled] = await Promise.allSettled([
        a((s) => receiveOrder(s, id, { lines: [{ lineId: o.lines[0]!.id, packs: 1 }], userId: "u1" })),
        a((s) => cancelOrder(s, id, { userId: "u2" })),
      ]);
      expect([received.status, cancelled.status].filter((x) => x === "fulfilled")).toHaveLength(1);
      const after = await a((s) => getOrder(s, id));
      expect(after.status).toBe(received.status === "fulfilled" ? "received" : "cancelled");
      expect(await total("lemonItem")).toBe(before + (received.status === "fulfilled" ? 12 : 0));
    });

    it("picks the packs for an ingredient sold in several sizes: least over, then fewest packs, and each pack's own price on the order", async () => {
      // Hand-worked: flour in 10 kg (€9.00, the first pack), 5 kg (€5.00) and 1 kg (€1.20); up to 10 kg, 4 kg on the shelf, so 6 kg are needed.
      let flourItem = "";
      await a(async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour sizes", pack: { priceCents: 900, qty: 10, unit: "kg" } });
        await addPack(s, ctx(), { ingredientId: ids.flour, qty: 5, unit: "kg", priceCents: 500 });
        await addPack(s, ctx(), { ingredientId: ids.flour, qty: 1000, unit: "g", priceCents: 120 });
        flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour, unit: "kg", minQty: 10, parQty: 10, locationIds: [ids.cooler!] });
        await recordCount(s, { itemId: flourItem, locationId: ids.cooler!, qty: 4, userId: "u1" });
      });
      const find = async (withPrices = true) =>
        (await a((sc) => orderSuggestions(sc, { withPrices }))).flatMap((g) => g.lines).find((l) => l.name === "Flour sizes")!;
      const line = await find();
      // 5 kg + 1 kg: nothing over; one 10 kg pack would be 4 kg over.
      expect(line).toMatchObject({ need: 6, over: 0 });
      expect(line.picks.map((p) => [p.packs, p.packQty, p.packUnit, p.packPriceCents])).toEqual([
        [1, 5, "kg", 500],
        [1, 1000, "g", 120],
      ]);
      expect(line.packs).toBe(1);
      // The supplier's total counts every pick: 5 kg at €5.00 and 1 kg at €1.20 are €6.20 of the group's total.
      const group = (await a((sc) => orderSuggestions(sc, { withPrices: true }))).find((g) =>
        g.lines.some((l) => l.name === "Flour sizes"),
      )!;
      const others = group.lines.filter((l) => l.name !== "Flour sizes").reduce((t, l) => t + (l.packPriceCents ?? 0) * l.packs, 0);
      expect(group.totalCents).toBe(620 + others);
      // Cooks see no prices on any pick.
      expect(JSON.stringify((await find(false)).picks)).not.toMatch(/cents/i);

      // The order takes one line per pack size, each with its own price.
      const id = await a((sc) =>
        createOrder(sc, {
          userId: "u1",
          lines: line.picks.map((p) => ({ ingredientId: line.ingredientId, packs: p.packs, packQty: p.packQty, packUnit: p.packUnit })),
        }),
      );
      const o = await a((sc) => getOrder(sc, id, { withPrices: true }));
      expect(o.lines.map((l) => [l.packs, l.packQty, l.packUnit, l.packPriceCents])).toEqual([
        [1, 5, "kg", 500],
        [1, 1000, "g", 120],
      ]);
      expect(o.totalCents).toBe(620);
      // Sent: 6 kg is on its way, so the flour is no longer suggested.
      await a((sc) => markOrdered(sc, id, { userId: "u1" }));
      expect(await find()).toBeUndefined();
      await a((sc) => cancelOrder(sc, id, { userId: "u1" }));

      // Pack sizes: a unit that measures something else is refused, the same size is not added twice, and one is removed and undone.
      await a(async (s) => {
        await expect(addPack(s, ctx(), { ingredientId: ids.flour, qty: 2, unit: "l" })).rejects.toThrow(/same as the first pack/);
        await expect(addPack(s, ctx(), { ingredientId: ids.flour, qty: 10, unit: "kg" })).rejects.toThrow(/first pack already/);
        await addPack(s, ctx(), { ingredientId: ids.flour, qty: 5, unit: "kg", priceCents: 450 });
        expect((await listPacks(s, { ingredientId: ids.flour, withPrices: true })).map((p) => [p.qty, p.unit, p.priceCents])).toEqual([
          [5, "kg", 450],
          [1000, "g", 120],
        ]);
        // An ingredient with other pack sizes is archived, not deleted: undoing a delete would not bring the sizes back.
        expect(await deleteIngredient(s, ctx(), ids.flour!)).toEqual({ archived: true });
        const [first] = await listPacks(s, { ingredientId: ids.flour });
        await deletePack(s, ctx(), first!.id);
        expect(await listPacks(s, { ingredientId: ids.flour })).toHaveLength(1);
      });
    });
  });
}
