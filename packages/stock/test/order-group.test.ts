import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, createVendor } from "@foodcost/kitchen";
import { cancelOrder, createOrder, getOrder, joinOrders, leaveGroup, markOrdered, togetherTable } from "../src/index.ts";

/* One order to a supplier for several sites: each site keeps its own order, and the orders that go out together share a group. */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `group-${++n}`, now: Date.now() });

for (const target of TARGETS) {
  describe(`orders for several sites on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    // Orders are listed oldest first, and an order's time is the clock's millisecond. Two drafts made within one millisecond would be
    // listed by their random ids, so each draft here waits for a millisecond of its own: the order below is then the order they were made in.
    let lastDraftAt = 0;
    const draft = async (siteId: string, vendor: string, packs: number) => {
      while (Date.now() <= lastDraftAt) await new Promise((r) => setTimeout(r, 1));
      const id = await a((s) =>
        createOrder(s, { siteId, vendorId: ids[vendor], lines: [{ ingredientId: ids.milk!, packs }], userId: "u1" }),
      );
      lastDraftAt = Date.now();
      return id;
    };
    const get = (id: string) => a((s) => getOrder(s, id, { withPrices: true }));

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
      for (const [id, name, created] of [
        ["site-a", "Main", 1],
        ["site-b", "Branch", 2],
        ["site-c", "Harbour", 3],
      ] as const)
        await admin.kysely
          .insertInto("sites")
          .values({
            id,
            company_id: "a",
            name,
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            archived_at: null,
            created_at: created,
          })
          .execute();
      await a(async (s) => {
        ids.dairy = await createVendor(s, ctx(), { name: "Dairy Co" });
        ids.other = await createVendor(s, ctx(), { name: "Other Co" });
        // A case of 6 l for €12.00.
        ids.milk = await createIngredient(s, ctx(), {
          name: "Oat milk",
          vendorId: ids.dairy,
          sku: "OM-6",
          pack: { priceCents: 1200, qty: 6, unit: "l" },
        });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("joins drafts for one supplier at different sites, sends them as one, and lets one leave or be cancelled", async () => {
      const main = await draft("site-a", "dairy", 2);
      const branch = await draft("site-b", "dairy", 3);
      const harbour = await draft("site-c", "dairy", 1);
      const elsewhere = await draft("site-b", "other", 1);
      const second = await draft("site-b", "dairy", 5);
      // A draft says which other drafts for the same supplier could go out with it: other sites only.
      expect((await get(main)).canJoin?.map((x) => [x.siteName, x.lines])).toEqual([
        ["Branch", 1],
        ["Harbour", 1],
        ["Branch", 1],
      ]);
      await expect(a((s) => joinOrders(s, main, elsewhere))).rejects.toThrow(/same supplier/);
      await expect(a((s) => joinOrders(s, main, main))).rejects.toThrow(/another site/);
      await a((s) => joinOrders(s, main, branch));
      // A second order for a site that is already in it is refused.
      await expect(a((s) => joinOrders(s, main, second))).rejects.toThrow(/already an order for that site/);
      await a((s) => joinOrders(s, harbour, branch));
      let o = await get(main);
      expect(o.siteName).toBe("Main");
      expect(o.together?.map((x) => [x.siteName, x.lines.map((l) => l.packs), x.totalCents])).toEqual([
        ["Branch", [3], 3600],
        ["Harbour", [1], 1200],
      ]);
      // Nothing more to join: the other Branch draft is for a site already in it.
      expect(o.canJoin).toBeUndefined();
      // One file for the supplier: every line with the site it is for. 2 + 3 + 1 cases.
      const table = togetherTable(o);
      expect(table.columns[0]).toEqual(["site", "Deliver to"]);
      expect(table.rows.map((r) => [r.site, r.item, r.packs, r.total])).toEqual([
        ["Main", "Oat milk", 2, 24],
        ["Branch", "Oat milk", 3, 36],
        ["Harbour", "Oat milk", 1, 12],
      ]);
      // Harbour leaves: two stay together.
      await a((s) => leaveGroup(s, harbour));
      expect((await get(harbour)).together).toBeUndefined();
      expect((await get(main)).together?.map((x) => x.siteName)).toEqual(["Branch"]);
      // Marking one as ordered marks the ones it went out with, and nothing else.
      await a((s) => markOrdered(s, branch, { userId: "u1" }));
      o = await get(main);
      expect([o.status, o.together?.map((x) => x.status)]).toEqual(["ordered", ["ordered"]]);
      expect((await get(harbour)).status).toBe("draft");
      expect((await get(second)).status).toBe("draft");
      // Sent, they stay together.
      await expect(a((s) => leaveGroup(s, main))).rejects.toThrow(/has been sent/);
      await expect(a((s) => joinOrders(s, harbour, main))).rejects.toThrow(/not sent yet/);
      // Cancelling one of two leaves the other an order on its own.
      await a((s) => cancelOrder(s, branch, { userId: "u1" }));
      o = await get(main);
      expect([o.status, o.together]).toEqual(["ordered", undefined]);
    });
  });
}
