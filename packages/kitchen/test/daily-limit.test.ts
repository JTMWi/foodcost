import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { getMenuItem, InputError, limitReached, menuForDisplay, saveMenuItem, soldToday } from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `limit-${++n}`, now: 1_765_000_000_000 });
// Tuesday 2026-12-08, 12:00 in Brussels. The business day starts at 05:00, so 02:00 on the 9th still belongs to the 8th.
const NOON = Date.UTC(2026, 11, 8, 11, 0);
const LATE_NIGHT = Date.UTC(2026, 11, 9, 1, 0);
const NEXT_MORNING = Date.UTC(2026, 11, 9, 9, 0);
const VIEW = {
  withCosts: false,
  withPrices: true,
  pricesIncludeTax: true,
  settings: { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 } },
};

for (const target of TARGETS) {
  describe(`daily limit on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let soup = "";
    let steak = "";
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);

    const sale = async (id: string, menuItemId: string, qty: number, at: number, siteId = "site-a", over: Record<string, unknown> = {}) => {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date(at - 5 * 3_600_000));
      await admin.kysely
        .insertInto("events")
        .values({
          id,
          company_id: "a",
          site_id: siteId,
          device_id: null,
          device_seq: null,
          user_id: null,
          type: "sale.recorded",
          business_date: day,
          training: 0,
          payload: JSON.stringify({ menuItemId, qty }),
          at,
          recorded_at: at,
          ...over,
        })
        .execute();
    };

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
          name: "site-a",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      const dish = (name: string, dailyLimit?: number | null) =>
        a((s) =>
          saveMenuItem(s, ctx(), { name, prices: [{ channel: "dine_in", priceCents: 1000, vatPercent: 12 }], components: [], dailyLimit }),
        );
      soup = await dish("Soup", 3);
      steak = await dish("Steak");
    });
    afterAll(async () => close());

    it("keeps a limit on the dish and shows it", async () => {
      const m = await a((s) => getMenuItem(s, soup, VIEW));
      expect(m).toMatchObject({ dailyLimit: 3, soldToday: 0, limitReached: false });
      expect(await a((s) => getMenuItem(s, steak, VIEW))).toMatchObject({
        dailyLimit: null,
        soldToday: null,
        limitReached: false,
      });
    });

    it("refuses a limit that is not a whole number from 1", async () => {
      for (const bad of [0, -2, 1.5, "many", 100_001])
        await expect(
          a((s) => saveMenuItem(s, ctx(), { name: "X", prices: [], components: [], dailyLimit: bad as number })),
        ).rejects.toThrow(InputError);
    });

    it("counts the sales of the business day, not the whole history, and shows sold out at the limit", async () => {
      await sale("e1", soup, 1, NOON - 3_600_000);
      await sale("e2", soup, 1, NOON);
      expect((await a((s) => soldToday(s, { now: NOON }))).get(soup)).toBe(2);
      expect(await a((s) => limitReached(s, { now: NOON }))).toEqual(new Set());
      await sale("e3", soup, 1, NOON + 60_000);
      expect(await a((s) => limitReached(s, { now: NOON + 60_000 }))).toEqual(new Set([soup]));
      const shown = await a((s) =>
        menuForDisplay(s, { channel: "dine_in", categories: [], pricesIncludeTax: true, siteId: "site-a", now: NOON + 60_000 }),
      );
      const items = shown.categories.flatMap((c) => c.items);
      expect(items.find((i) => i.id === soup)?.soldOut).toBe(true);
      expect(items.find((i) => i.id === steak)?.soldOut).toBe(false);
    });

    it("still counts a sale after midnight in the same business day, and starts again the next morning", async () => {
      expect(await a((s) => limitReached(s, { now: LATE_NIGHT }))).toEqual(new Set([soup]));
      expect(await a((s) => limitReached(s, { now: NEXT_MORNING }))).toEqual(new Set());
      const shown = await a((s) =>
        menuForDisplay(s, { channel: "dine_in", categories: [], pricesIncludeTax: true, siteId: "site-a", now: NEXT_MORNING }),
      );
      expect(shown.categories.flatMap((c) => c.items).find((i) => i.id === soup)?.soldOut).toBe(false);
    });

    it("gives back what a guest sent back, and leaves training sales out", async () => {
      await admin.kysely
        .insertInto("events")
        .values({
          id: "w1",
          company_id: "a",
          site_id: "site-a",
          device_id: null,
          device_seq: null,
          user_id: null,
          type: "stock.wasted",
          business_date: "2026-12-08",
          training: 0,
          payload: JSON.stringify({ menuItemId: soup, qty: 1, sentBackOf: "e3" }),
          at: NOON + 120_000,
          recorded_at: NOON + 120_000,
        })
        .execute();
      expect(await a((s) => limitReached(s, { now: NOON + 120_000 }))).toEqual(new Set());
      await sale("t1", soup, 5, NOON + 180_000, "site-a", { training: 1 });
      expect(await a((s) => limitReached(s, { now: NOON + 180_000 }))).toEqual(new Set());
    });
  });
}
