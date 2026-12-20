import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { compareAnswers, convertSame, getRequest, markSent, saveAnswers, saveRequest } from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 20, 10);
const BY = { userId: "u1" };

for (const target of TARGETS) {
  describe(`price requests on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const refused = async (p: Promise<unknown>) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
    };
    const vendor = (id: string, name: string, email: string | null) =>
      a((s) =>
        s
          .insertInto("vendors", {
            id,
            name,
            contact: null,
            order_email: email,
            notes: null,
            lead_time_days: null,
            min_order_cents: null,
            delivery_cost_cents: null,
            free_delivery_cents: null,
            delivery_days: null,
            order_deadline: null,
            order_days_before: null,
            order_by_minute: null,
            payment_days: null,
            archived_at: null,
            created_at: 0,
          })
          .execute(),
      );
    const input = {
      siteId: "a-site",
      title: "Winter order",
      neededBy: "2026-12-28",
      replyBy: "2026-12-23",
      lines: [
        { name: "Flour", qty: 50, unit: "kg" },
        { name: "Olive oil", qty: 10, unit: "l", packNote: "5 l cans" },
      ],
      vendorIds: ["v1", "v2"],
    };

    beforeAll(async () => {
      const w = await world(target);
      db = w.db;
      close = w.close;
      await vendor("v1", "Bakery Supply", "orders@bakery.example");
      await vendor("v2", "Oil Co", null);
    });
    afterAll(() => close());

    it("works out unit prices, totals, the best single supplier and the best mix", async () => {
      const id = await a((s) => saveRequest(s, { ...input, title: "Compare" }, BY, undefined, NOW));
      await a((s) => markSent(s, id, ["v1", "v2"], "print", NOW));
      const r = await a((s) => getRequest(s, id));
      const [flour, oil] = r.lines.map((l) => l.id) as [string, string];
      // Bakery: flour in 25 kg sacks at 30.00 (1.20 a kg), oil 5 l at 40.00 (8.00 a l); delivery 15.00 free from 100.00.
      await a((s) =>
        saveAnswers(
          s,
          id,
          "v1",
          {
            terms: { deliveryCostCents: 1500, freeDeliveryCents: 10000, daysToPay: 30, validUntil: "2026-12-31" },
            lines: [
              { lineId: flour, packQty: 25, packUnit: "kg", packPriceCents: 3000 },
              { lineId: oil, packQty: 5, packUnit: "l", packPriceCents: 4000 },
            ],
          },
          BY,
          NOW,
        ),
      );
      // Oil Co: only oil, 10 l at 60.00 (6.00 a l), delivery 10.00.
      await a((s) =>
        saveAnswers(
          s,
          id,
          "v2",
          {
            terms: { deliveryCostCents: 1000 },
            lines: [
              { lineId: oil, packQty: 10, packUnit: "l", packPriceCents: 6000 },
              { lineId: flour, available: false },
            ],
          },
          BY,
          NOW,
        ),
      );
      const c = await a((s) => compareAnswers(s, id));
      const flourRow = c.lines.find((l) => l.lineId === flour)!;
      expect(flourRow.offers.find((o) => o.vendorId === "v1")).toMatchObject({ unitCents: 120, packs: 2, lineCents: 6000, cheapest: true });
      const oilRow = c.lines.find((l) => l.lineId === oil)!;
      expect(oilRow.offers.find((o) => o.vendorId === "v2")).toMatchObject({ unitCents: 600, packs: 1, lineCents: 6000, cheapest: true });
      // Bakery: 60.00 + 2 x 40.00 = 140.00 (free delivery from 100.00); Oil Co priced one of two lines.
      const bakery = c.suppliers.find((s) => s.vendorId === "v1")!;
      expect(bakery).toMatchObject({ goodsCents: 14000, deliveryCents: 0, totalCents: 14000, complete: true, freeDelivery: true });
      expect(c.suppliers.find((s) => s.vendorId === "v2")).toMatchObject({ complete: false, priced: 1, totalCents: 7000 });
      expect(c.bestSingle).toEqual({ vendorId: "v1", totalCents: 14000 });
      // The mix: flour from the bakery (60.00 + 15.00 delivery, under the free amount), oil from Oil Co (60.00 + 10.00) = 145.00, dearer than 140.00.
      expect(c.bestMix).toMatchObject({ goodsCents: 12000, deliveryCents: 2500, totalCents: 14500 });
      expect(c.mixSavesCents).toBe(0);
    });

    it("refuses answers before the request is sent, and sets only the same kind of amount against each other", async () => {
      const id = await a((s) => saveRequest(s, { ...input, title: "Draft" }, BY, undefined, NOW));
      await refused(a((s) => saveAnswers(s, id, "v1", { lines: [] }, BY, NOW)));
      expect(convertSame(500, "g", "kg")).toBe(0.5);
      expect(convertSame(1, "l", "kg")).toBeNull();
    });
  });
}
