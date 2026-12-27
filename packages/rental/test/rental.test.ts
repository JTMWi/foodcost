import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addBlock,
  assetCalendar,
  assetCount,
  checkAvailability,
  deleteAsset,
  getAsset,
  listAssets,
  listBlocks,
  removeBlock,
  saveAsset,
  setArchived,
} from "../src/index.ts";
import { world } from "./setup.ts";

const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 20, 10);
const BY = { userId: "u1" };
const PRICE = { mayPrice: true };
const NO_PRICE = { mayPrice: false };

for (const target of TARGETS) {
  describe(`rental items on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const refused = async (p: Promise<unknown>, field?: string) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
      if (field) expect((err as InputError).field).toBe(field);
    };
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());

    let chairs = "";
    let van = "";
    it("saves a group of identical items and a single one, with their rate cards", async () => {
      chairs = await a((s) =>
        saveAsset(
          s,
          {
            siteId: "a-site",
            name: "Chair",
            category: "Furniture",
            kind: "quantity",
            quantity: 50,
            purchaseValueCents: 2500,
            replacementValueCents: 3000,
            rates: [
              { per: "day", priceCents: 150 },
              { per: "weekend", priceCents: 250, minPeriods: 1 },
            ],
          },
          PRICE,
          undefined,
          NOW,
        ),
      );
      van = await a((s) =>
        saveAsset(
          s,
          {
            siteId: "a-site",
            name: "Van",
            category: "Vehicles",
            kind: "single",
            quantity: 9,
            bufferMinutes: 60,
            rates: [{ per: "day", priceCents: 9000 }],
          },
          PRICE,
          undefined,
          NOW,
        ),
      );
      const c = await a((s) => getAsset(s, chairs, { withPrices: true }));
      expect(c).toMatchObject({ name: "Chair", kind: "quantity", quantity: 50, purchaseValueCents: 2500, replacementValueCents: 3000 });
      expect(c.rates).toEqual([
        { per: "day", priceCents: 150, minPeriods: 1 },
        { per: "weekend", priceCents: 250, minPeriods: 1 },
      ]);
      // A single item is one, whatever number was typed.
      expect(await a((s) => getAsset(s, van))).toMatchObject({ kind: "single", quantity: 1, bufferMinutes: 60 });
    });

    it("leaves prices and values out for a reader who may not see them, and leaves them alone when such a person saves", async () => {
      const plain = await a((s) => getAsset(s, chairs));
      expect(plain).not.toHaveProperty("rates");
      expect(plain).not.toHaveProperty("purchaseValueCents");
      expect((await a((s) => listAssets(s)))[0]).not.toHaveProperty("rates");
      await a((s) => saveAsset(s, { name: "Chair, stacking", purchaseValueCents: 1, rates: [] }, NO_PRICE, chairs, NOW + 1));
      const after = await a((s) => getAsset(s, chairs, { withPrices: true }));
      expect(after).toMatchObject({ name: "Chair, stacking", purchaseValueCents: 2500 });
      expect(after.rates).toHaveLength(2);
    });

    it("changes only the prices that changed, and drops one that was taken off the card", async () => {
      await a((s) => saveAsset(s, { rates: [{ per: "day", priceCents: 200 }] }, PRICE, chairs, NOW + 2));
      const c = await a((s) => getAsset(s, chairs, { withPrices: true }));
      expect(c.rates).toEqual([{ per: "day", priceCents: 200, minPeriods: 1 }]);
    });

    it("refuses what makes no sense, and says which field", async () => {
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: " " }, PRICE)),
        "name",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: "X", kind: "fleet" }, PRICE)),
        "kind",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: "X", kind: "quantity", quantity: 0 }, PRICE)),
        "quantity",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: "X", kind: "quantity", quantity: 1.5 }, PRICE)),
        "quantity",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "nowhere", name: "X" }, PRICE)),
        "siteId",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "b-site", name: "X" }, PRICE)),
        "siteId",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: "X", rates: [{ per: "year", priceCents: 1 }] }, PRICE)),
        "rates.0.per",
      );
      await refused(
        a((s) =>
          saveAsset(
            s,
            {
              siteId: "a-site",
              name: "X",
              rates: [
                { per: "day", priceCents: 1 },
                { per: "day", priceCents: 2 },
              ],
            },
            PRICE,
          ),
        ),
        "rates.1.per",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: "X", rates: [{ per: "day", priceCents: -5 }] }, PRICE)),
        "rates.0.priceCents",
      );
      await refused(
        a((s) => saveAsset(s, { siteId: "a-site", name: "X", bufferMinutes: -1 }, PRICE)),
        "bufferMinutes",
      );
      await refused(a((s) => saveAsset(s, { name: "Gone" }, PRICE, "no-such-item")));
    });

    it("keeps one business's items from another", async () => {
      expect(await b((s) => listAssets(s))).toEqual([]);
      await refused(b((s) => getAsset(s, chairs)));
      await refused(b((s) => addBlock(s, chairs, { from: NOW, to: NOW + H }, BY)));
    });

    it("says what is free for a period: blocks take units out, a buffer holds a single item back", async () => {
      const from = Date.UTC(2026, 11, 22, 10);
      const to = Date.UTC(2026, 11, 22, 14);
      await a((s) => addBlock(s, chairs, { from: from + H, to: to + H, qty: 20, reason: "Wedding" }, BY, NOW));
      await a((s) => addBlock(s, van, { from: Date.UTC(2026, 11, 22, 6), to: Date.UTC(2026, 11, 22, 9), reason: "Service" }, BY, NOW));
      const row = (list: Awaited<ReturnType<typeof checkAvailability>>, id: string) => list.find((r) => r.assetId === id)!;
      const asked = await a((s) => checkAvailability(s, { from, to }));
      expect(row(asked, chairs)).toMatchObject({ total: 50, free: 30, name: "Chair, stacking" });
      // The service ends at 09:00 and the van is kept back for an hour: free from 10:00.
      expect(row(asked, van).free).toBe(1);
      const early = await a((s) => checkAvailability(s, { from: Date.UTC(2026, 11, 22, 9), to: Date.UTC(2026, 11, 22, 12) }));
      expect(row(early, van).free).toBe(0);
      expect(await a((s) => checkAvailability(s, { from, to, category: "Vehicles" }))).toHaveLength(1);
      await refused(
        a((s) => checkAvailability(s, { from: to, to: from })),
        "to",
      );
    });

    it("draws the days of an item on the wall clock of its place", async () => {
      // 20 chairs are held out from 11:00 to 15:00 on 22 December, Brussels time is an hour ahead: 12:00 to 16:00 there.
      const cal = await a((s) => assetCalendar(s, chairs, "2026-12-21", 3));
      expect(cal).toMatchObject({ total: 50, timeZone: "Europe/Brussels" });
      expect(cal.days).toEqual([
        { day: "2026-12-21", free: 50 },
        { day: "2026-12-22", free: 30 },
        { day: "2026-12-23", free: 50 },
      ]);
      await refused(
        a((s) => assetCalendar(s, chairs, "soon", 3)),
        "from",
      );
      await refused(
        a((s) => assetCalendar(s, chairs, "2026-12-21", 0)),
        "days",
      );
      await refused(
        a((s) => assetCalendar(s, chairs, "2026-12-21", 400)),
        "days",
      );
    });

    it("checks a block against the item", async () => {
      await refused(
        a((s) => addBlock(s, chairs, { from: NOW, to: NOW }, BY)),
        "to",
      );
      await refused(
        a((s) => addBlock(s, chairs, { from: NOW, to: NOW + H, qty: 51 }, BY)),
        "qty",
      );
      await refused(
        a((s) => addBlock(s, chairs, { from: NOW, to: NOW + H, qty: 0 }, BY)),
        "qty",
      );
      await refused(
        a((s) => addBlock(s, chairs, { from: "now", to: NOW + H }, BY)),
        "from",
      );
      // A block with no number holds out every unit.
      const id = await a((s) => addBlock(s, chairs, { from: NOW, to: NOW + H }, BY, NOW));
      expect((await a((s) => listBlocks(s, chairs))).find((x) => x.id === id)).toMatchObject({ qty: 50 });
      await a((s) => removeBlock(s, id));
      expect((await a((s) => listBlocks(s, chairs))).some((x) => x.id === id)).toBe(false);
      await refused(a((s) => removeBlock(s, id)));
    });

    it("won't make an item smaller than a block holds out, and won't delete one with blocks", async () => {
      await refused(
        a((s) => saveAsset(s, { quantity: 10 }, PRICE, chairs)),
        "quantity",
      );
      await refused(a((s) => deleteAsset(s, chairs)));
    });

    it("archives an item out of the lists, brings it back, and deletes one nothing refers to", async () => {
      const before = await a((s) => assetCount(s));
      await a((s) => setArchived(s, van, true, NOW));
      expect((await a((s) => listAssets(s))).map((x) => x.id)).not.toContain(van);
      expect((await a((s) => listAssets(s, { archived: true }))).map((x) => x.id)).toEqual([van]);
      expect(await a((s) => assetCount(s))).toBe(before - 1);
      await refused(a((s) => addBlock(s, van, { from: NOW, to: NOW + H }, BY)));
      expect((await a((s) => checkAvailability(s, { from: NOW, to: NOW + H }))).map((x) => x.assetId)).not.toContain(van);
      await a((s) => setArchived(s, van, false));
      expect(await a((s) => assetCount(s))).toBe(before);
      const spare = await a((s) => saveAsset(s, { siteId: "a-site", name: "Spare" }, PRICE));
      await a((s) => deleteAsset(s, spare));
      await refused(a((s) => getAsset(s, spare)));
    });
  });
}
