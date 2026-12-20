import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  AHEAD_DAYS,
  cleanGuest,
  cleanPickup,
  forgetPhones,
  guestOrderByCode,
  listGuestOrders,
  listPages,
  pageByCode,
  recordGuestOrder,
  replaceCode,
  setPage,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 20, 10);
const MIN = 60_000;

describe("what a guest sends is checked", () => {
  it("needs a name, tidies the words and refuses a phone that is not one", () => {
    expect(cleanGuest({ name: "  Noor   Aziz ", phone: "+32 470 12 34 56", note: " no   onions " })).toEqual({
      name: "Noor Aziz",
      phone: "+32 470 12 34 56",
      note: "no onions",
    });
    expect(() => cleanGuest({ name: " " })).toThrow(InputError);
    expect(() => cleanGuest({ name: "A", phone: "call me" })).toThrow(InputError);
    expect(cleanGuest({ name: "A" }).phone).toBeNull();
  });

  it("keeps the pickup between the page's notice and two weeks ahead", () => {
    expect(cleanPickup(NOW + 30 * MIN, 30, NOW)).toBe(NOW + 30 * MIN);
    expect(() => cleanPickup(NOW + 10 * MIN, 30, NOW)).toThrow(InputError);
    expect(() => cleanPickup(NOW + (AHEAD_DAYS + 1) * 86_400_000, 30, NOW)).toThrow(InputError);
    expect(() => cleanPickup("soon", 30, NOW)).toThrow(InputError);
  });
});

for (const target of TARGETS) {
  describe(`online ordering pages on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    beforeAll(async () => {
      ({ db, close } = await world(target));
    });
    afterAll(async () => close());

    it("makes one page per site, off, and opens it only once switched on", async () => {
      const pages = await a((s) => listPages(s, NOW));
      expect(pages).toHaveLength(1);
      expect(pages[0]).toMatchObject({ siteId: "a-site", enabled: false, leadMinutes: 30 });
      expect(await a((s) => pageByCode(s, pages[0]!.code))).toBeNull();
      const on = await a((s) => setPage(s, "a-site", { enabled: true, leadMinutes: 15 }, NOW));
      expect(on.enabled).toBe(true);
      expect((await a((s) => pageByCode(s, on.code)))?.leadMinutes).toBe(15);
      await expect(a((s) => setPage(s, "a-site", { leadMinutes: 2000 }))).rejects.toBeInstanceOf(InputError);
      await expect(a((s) => setPage(s, "b-site", { enabled: true }))).rejects.toBeInstanceOf(InputError);
    });

    it("never shows one business the page of another", async () => {
      const mine = (await a((s) => listPages(s)))[0]!;
      expect(await b((s) => pageByCode(s, mine.code))).toBeNull();
    });

    it("stops the old address the moment a new one is made", async () => {
      const before = (await a((s) => listPages(s)))[0]!;
      const after = await a((s) => replaceCode(s, "a-site", NOW));
      expect(after.code).not.toBe(before.code);
      expect(await a((s) => pageByCode(s, before.code))).toBeNull();
      expect(await a((s) => pageByCode(s, after.code))).not.toBeNull();
    });

    it("keeps a guest order under its own code and forgets the phone later", async () => {
      const page = (await a((s) => listPages(s)))[0]!;
      const order = await a((s) =>
        recordGuestOrder(
          s,
          {
            pageId: page.id,
            siteId: "a-site",
            kitchenOrderId: "k1",
            name: "Noor",
            phone: "+32 470 12 34 56",
            note: null,
            readyAt: NOW + 60 * MIN,
          },
          NOW,
        ),
      );
      expect(order.code).toMatch(/^[2-9a-hj-km-np-z]{10}$/);
      expect((await a((s) => guestOrderByCode(s, order.code)))?.name).toBe("Noor");
      expect(await b((s) => guestOrderByCode(s, order.code))).toBeNull();
      expect(await a((s) => listGuestOrders(s, "a-site"))).toHaveLength(1);
      await a((s) => forgetPhones(s, NOW + 1));
      expect((await a((s) => guestOrderByCode(s, order.code)))?.phone).toBeNull();
    });
  });
}
