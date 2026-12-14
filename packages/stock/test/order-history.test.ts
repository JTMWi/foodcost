import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveMenuItem } from "@foodcost/kitchen";
import { createLocation, getStock, orderHistory, recordCount, recordUsage, sendBack, trackItem } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `oh-${++n}`, now: 1_765_000_000_000 });
const NOW = 1_765_000_000_000;

for (const target of TARGETS) {
  describe(`order history on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const level = async () => (await withCompany(db, "a", (s) => getStock(s))).items.find((i) => i.id === ids.item)!.levels[ids.loc!];
    const sold = (qty: number, extra: object = {}) =>
      withCompany(db, "a", (s) =>
        recordUsage(s, {
          kind: "sold",
          menuItemId: ids.soup!,
          qty,
          userId: "u1",
          at: NOW - 60_000,
          eventId: crypto.randomUUID(),
          ...extra,
        }),
      );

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
      await withCompany(db, "a", async (s) => {
        const leek = await createIngredient(s, ctx(), { name: "Leek" });
        ids.loc = await createLocation(s, ctx(), { name: "Cooler" });
        ids.item = await trackItem(s, ctx(), { ingredientId: leek, unit: "kg", locationIds: [ids.loc] });
        // Counted before the orders of this file, which happen around NOW: use from before a count would not come off again.
        await recordCount(s, { itemId: ids.item, locationId: ids.loc, qty: 10, userId: "u1", at: NOW - 3_600_000 });
        ids.soup = await saveMenuItem(s, ctx(), {
          name: "Leek soup",
          prices: [{ channel: "dine_in", priceCents: 600, vatPercent: 6 }],
          components: [{ ingredientId: leek, qty: 250, unit: "g" }],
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

    it("lists what was sold, newest first, with names and amounts only", async () => {
      await sold(2);
      await withCompany(db, "a", (s) => recordUsage(s, { kind: "sold", menuItemId: ids.soup!, qty: 1, userId: "u2", at: NOW - 30_000 }));
      const list = await withCompany(db, "a", (s) => orderHistory(s, { siteId: "site-a", now: NOW }));
      expect(list.map((e) => [e.name, e.qty, e.userId, e.sentBackQty])).toEqual([
        ["Leek soup", 1, "u2", 0],
        ["Leek soup", 2, "u1", 0],
      ]);
      expect(JSON.stringify(list)).not.toMatch(/price|cents|total/i);
    });

    it("books a throw-away with the reason 'Sent back by a guest', linked to the entry, and takes stock off", async () => {
      const before = await level();
      const [entry] = (await withCompany(db, "a", (s) => orderHistory(s, { siteId: "site-a", now: NOW }))).filter((e) => e.qty === 2);
      const r = await withCompany(db, "a", (s) => sendBack(s, { soldEventId: entry!.id, qty: 1, userId: "u3", now: NOW }));
      expect(r.moves.length).toBe(1);
      expect(await level()).toBeCloseTo(before! - 0.25, 6);
      const ev = await withCompany(db, "a", (s) =>
        s.selectFrom("events").select(["type", "payload"]).where("id", "=", r.eventId).executeTakeFirstOrThrow(),
      );
      expect(ev.type).toBe("stock.wasted");
      expect(JSON.parse(ev.payload)).toMatchObject({ reason: "Sent back by a guest", sentBackOf: entry!.id, menuItemId: ids.soup, qty: 1 });
      const after = await withCompany(db, "a", (s) => orderHistory(s, { siteId: "site-a", now: NOW }));
      expect(after.find((e) => e.id === entry!.id)).toMatchObject({ sentBackQty: 1 });
    });

    it("sends back the rest by default, refuses more than was sold, and records one try again once", async () => {
      const [entry] = (await withCompany(db, "a", (s) => orderHistory(s, { siteId: "site-a", now: NOW }))).filter((e) => e.qty === 2);
      const again = crypto.randomUUID();
      const first = await withCompany(db, "a", (s) => sendBack(s, { soldEventId: entry!.id, userId: "u3", eventId: again, now: NOW }));
      expect(first.duplicate).toBe(false);
      const level1 = await level();
      const retry = await withCompany(db, "a", (s) => sendBack(s, { soldEventId: entry!.id, userId: "u3", eventId: again, now: NOW }));
      expect(retry.duplicate).toBe(true);
      expect(await level()).toBe(level1);
      await expect(withCompany(db, "a", (s) => sendBack(s, { soldEventId: entry!.id, userId: "u3", now: NOW }))).rejects.toThrow(
        /sent back already/,
      );
      await expect(withCompany(db, "a", (s) => sendBack(s, { soldEventId: "nope", userId: "u3", now: NOW }))).rejects.toThrow(
        /isn't on the list/,
      );
    });

    it("leaves out training orders and other sites' entries", async () => {
      await sold(5, { training: true });
      const list = await withCompany(db, "a", (s) => orderHistory(s, { siteId: "site-a", now: NOW }));
      expect(list.some((e) => e.qty === 5)).toBe(false);
      expect(await withCompany(db, "a", (s) => orderHistory(s, { siteId: "other", now: NOW }))).toEqual([]);
    });
  });
}
