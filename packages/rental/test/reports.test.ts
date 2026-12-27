import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addDamage,
  rentalReport,
  reportCsv,
  saveAsset,
  saveBooking,
  saveCustomer,
  setBookingStatus,
  setDeposit,
  takeDeposit,
} from "../src/index.ts";
import { world } from "./setup.ts";

const D = 24 * 3_600_000;
const MON = Date.UTC(2026, 11, 21, 8);
const NOW = Date.UTC(2026, 11, 20, 10);
const BY = { userId: "u1" };
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));

for (const target of TARGETS) {
  describe(`rental reports on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    let drill = "";
    let chair = "";
    beforeAll(async () => {
      ({ db, close } = await world(target));
      drill = await a((s) =>
        saveAsset(
          s,
          { siteId: "a-site", name: "Drill", kind: "single", quantity: 1, rates: [{ per: "day", priceCents: 1500 }] },
          { mayPrice: true },
          undefined,
          NOW,
        ),
      );
      chair = await a((s) =>
        saveAsset(
          s,
          { siteId: "a-site", name: "Chair", kind: "quantity", quantity: 10, rates: [{ per: "day", priceCents: 100 }] },
          { mayPrice: true },
          undefined,
          NOW,
        ),
      );
      const ann = await a((s) => saveCustomer(s, sealer, { name: "Ann" }, undefined, NOW));
      // Two days of the drill (3000) and four chairs for one day (400); both went out.
      const two = await a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON, to: MON + 2 * D, lines: [{ assetId: drill, qty: 1 }] },
          { mayPrice: true },
          BY,
          undefined,
          NOW,
        ),
      );
      const one = await a((s) =>
        saveBooking(
          s,
          { customerId: ann, siteId: "a-site", from: MON, to: MON + D, lines: [{ assetId: chair, qty: 4 }] },
          { mayPrice: true },
          BY,
          undefined,
          NOW,
        ),
      );
      for (const id of [two, one]) {
        await a((s) => setBookingStatus(s, id, "confirmed", NOW));
        await a((s) => s.updateTable("rental_bookings").set({ status: "out" }).where("id", "=", id).execute());
      }
      await a((s) => setDeposit(s, one, 2500, NOW));
      await a((s) => takeDeposit(s, one, NOW));
      await a((s) => addDamage(s, { assetId: drill, description: "Cracked case", costCents: 1200, hold: false }, BY, MON + D));
    }, 60_000);
    afterAll(async () => close());

    it("counts what went out, shares price by overlap and answers money only to a money reader", async () => {
      const r = await a((s) => rentalReport(s, { from: MON, to: MON + 4 * D }, { withMoney: true }));
      const drillRow = r.assets.find((x) => x.name === "Drill")!;
      expect(drillRow).toMatchObject({
        bookings: 1,
        heldDays: 2,
        utilisationPercent: 50,
        idleDays: 2,
        revenueCents: 3000,
        damageCostCents: 1200,
      });
      const chairRow = r.assets.find((x) => x.name === "Chair")!;
      expect(chairRow).toMatchObject({ heldDays: 4, utilisationPercent: 10, idleDays: 36, revenueCents: 400 });
      expect(r.totals).toMatchObject({ bookings: 2, revenueCents: 3400, damageCostCents: 1200 });
      expect(r.deposits).toEqual({ count: 1, heldCents: 2500 });
      expect(r.damageOpen).toBe(1);

      // Only the first day of the drill's two days is inside this period: half the price.
      const half = await a((s) => rentalReport(s, { from: MON, to: MON + D }, { withMoney: true }));
      expect(half.assets.find((x) => x.name === "Drill")).toMatchObject({ heldDays: 1, revenueCents: 1500 });

      const plain = await a((s) => rentalReport(s, { from: MON, to: MON + 4 * D }, { withMoney: false }));
      expect(JSON.stringify(plain)).not.toMatch(/revenueCents|damageCostCents|heldCents/);
    });

    it("refuses a backwards or too long period and writes a CSV with a decimal comma", async () => {
      await expect(a((s) => rentalReport(s, { from: MON, to: MON }, { withMoney: true }))).rejects.toBeInstanceOf(InputError);
      await expect(a((s) => rentalReport(s, { from: MON, to: MON + 400 * D }, { withMoney: true }))).rejects.toBeInstanceOf(InputError);
      const csv = reportCsv(await a((s) => rentalReport(s, { from: MON, to: MON + 4 * D }, { withMoney: true })));
      expect(csv.split("\r\n")[0]).toBe("Item;Category;Number;Rentals;Days held;Used %;Days idle;Revenue;Damage cost");
      expect(csv).toContain("Drill;;1;1;2;50;2;30,00;12,00");
    });
  });
}
