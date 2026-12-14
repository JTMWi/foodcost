import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, createVendor, toCsv, updateIngredient } from "@foodcost/kitchen";
import { createLocation, createOrder, markOrdered, receiveOrder, trackItem } from "@foodcost/stock";
import {
  addPaper,
  applyInvoice,
  invoiceMoment,
  listPapers,
  paperFile,
  preparePaper,
  readInvoice,
  removePaper,
  saveInvoicePreview,
  supplierOverview,
  supplierOverviewTable,
  supplierSpend,
} from "../src/index.ts";

const DAY = 86_400_000;
const NOW = Date.now();
let n = 0;
const at = (daysAgo: number): ChangeContext => ({ userId: "u1", source: "app", batchId: `spend-${++n}`, now: NOW - daysAgo * DAY });
// Butter 10 kg at 10.00 = 100.00; flour 300 kg at 1.00 = 300.00; transport 15.00, which is no product.
const CSV =
  "Article;Description;Qty;Unit price;Total\nBUT;Butter 1 kg;10;10,00;100,00\nFLR;Flour 1 kg;300;1,00;300,00\n;Transport;1;15,00;15,00\n";

/* Supplier statistics, phase 4: what was bought, the weighted price change, how orders came in, and kept papers. */
for (const target of TARGETS) {
  describe(`supplier spend on ${target.name}`, () => {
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
        ids.metro = await createVendor(s, at(20), { name: "Metro" });
        // Butter went from 9.00 to 9.90 a kg ten days ago (+10 %); flour did not move.
        ids.butter = await createIngredient(s, at(20), {
          name: "Butter",
          vendorId: ids.metro,
          sku: "BUT",
          pack: { priceCents: 900, qty: 1, unit: "kg" },
        });
        ids.flour = await createIngredient(s, at(20), {
          name: "Flour",
          vendorId: ids.metro,
          sku: "FLR",
          pack: { priceCents: 100, qty: 1, unit: "kg" },
        });
        await updateIngredient(s, at(10), ids.butter, { pack: { priceCents: 990, qty: 1, unit: "kg" } });
      });
    }, 30_000);
    afterAll(async () => {
      await close?.();
    });

    it("adds up an applied invoice per supplier, with its charges apart, and weighs the price change by what was bought", async () => {
      const read = await readInvoice(Buffer.from(CSV), "builtin");
      expect(read.lines.map((l) => l.description)).toEqual(["Butter 1 kg", "Flour 1 kg"]);
      expect(read.charges?.map((l) => l.description)).toEqual(["Transport"]);
      const preview = await a((s) =>
        saveInvoicePreview(s, { bytes: Buffer.from(CSV), read, filename: "m.csv", vendorId: ids.metro!, userId: "u1" }),
      );
      expect(preview.lines.map((l) => l.match.ingredientId)).toEqual([ids.butter, ids.flour]);
      // Nothing counts until the invoice is applied.
      expect(await a((s) => supplierSpend(s, { from: NOW - 30 * DAY, to: Date.now() + DAY }))).toEqual([]);
      await a((s) =>
        applyInvoice(
          s,
          at(0),
          {
            id: preview.id,
            vendorId: ids.metro!,
            lines: [{ ingredientId: ids.butter!, priceCents: 1000, packQty: 1, packUnit: "kg" }, { skip: true }],
          },
          { pricesIncludeTax: false },
        ),
      );
      const [metro] = await a((s) => supplierSpend(s, { from: NOW - 30 * DAY, to: Date.now() + DAY }));
      // A line whose price was not taken over was still bought: 100.00 + 300.00.
      expect(metro).toMatchObject({ vendorId: ids.metro, name: "Metro", invoices: 1, goodsCents: 40000, chargesCents: 1500 });
      expect([...metro!.byIngredient]).toEqual([
        [ids.butter, 10000],
        [ids.flour, 30000],
      ]);

      const o = await a((s) => supplierOverview(s, "30", Date.now() + 1000));
      const row = o.suppliers.find((x) => x.vendorId === ids.metro)!;
      expect(row.spend).toEqual({ invoices: 1, goodsCents: 40000, chargesCents: 1500 });
      // Butter: 9.00 -> 9.90 -> 10.00 (the invoice) = +11.1111 %. Flour 0 %. Plain average 5.5556 %.
      expect(row.averagePercent).toBeCloseTo(5.5556, 3);
      // Weighted: (100.00 x 11.1111 + 300.00 x 0) / 400.00 = 2.7778 %: most of the money went to what did not move.
      expect(row.weighted!.coveredCents).toBe(40000);
      expect(row.weighted!.percent).toBeCloseTo(2.7778, 3);
      expect(row.reliability).toBeNull();
      await expect(a((s) => supplierOverview(s, "week"))).rejects.toThrow(/Choose 30 days/);
    });

    it("believes the printed date unless it is far from the day the invoice was applied", () => {
      const applied = Date.parse("2026-12-14T09:00:00Z");
      expect(invoiceMoment("2026-11-30", applied)).toBe(Date.parse("2026-11-30T12:00:00Z"));
      expect(invoiceMoment("", applied)).toBe(applied);
      expect(invoiceMoment("2062-11-30", applied)).toBe(applied);
      expect(invoiceMoment("30/11/2026", applied)).toBe(applied);
    });

    it("says how a supplier's orders came in: packs received of packs ordered, and lines that came short", async () => {
      await a(async (s) => {
        const store = await createLocation(s, at(0), { name: "Store" });
        await trackItem(s, at(0), { ingredientId: ids.butter!, unit: "kg", locationIds: [store] });
        await trackItem(s, at(0), { ingredientId: ids.flour!, unit: "kg", locationIds: [store] });
        const id = await createOrder(s, {
          vendorId: ids.metro!,
          lines: [
            { ingredientId: ids.butter!, packs: 10 },
            { ingredientId: ids.flour!, packs: 5 },
          ],
          userId: "u1",
        });
        await markOrdered(s, id, { userId: "u1", via: "manual" });
        const order = (await receiveOrder(s, id, { lines: [], userId: "u1" })).order;
        // 8 of 10 butter and all 5 flour came in, and the order was closed with the rest missing.
        await receiveOrder(s, id, {
          lines: [
            { lineId: order.lines[0]!.id, packs: 8 },
            { lineId: order.lines[1]!.id, packs: 5 },
          ],
          close: true,
          userId: "u1",
        });
      });
      const o = await a((s) => supplierOverview(s, "30", Date.now() + 1000));
      const row = o.suppliers.find((x) => x.vendorId === ids.metro)!;
      // 13 of 15 packs = 86.7 %.
      expect(row.reliability).toMatchObject({ orders: 1, lines: 2, linesShort: 1, packsOrdered: 15, packsReceived: 13, fillPercent: 86.7 });
      expect(row.reliability!.averageDays).toBe(0);
      const csv = toCsv(supplierOverviewTable(o.suppliers), true);
      expect(csv).toContain("Metro;1;400;15;2,78;5,56;1;86,7;1;0");
    });

    it("keeps a paper of a supplier as it came, with its type read from the bytes", async () => {
      const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
      expect(() =>
        preparePaper({ bytes: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), filename: "x.exe", kind: "other" }),
      ).toThrow(/Use a PDF/);
      expect(() => preparePaper({ bytes: pdf, filename: "n.pdf", kind: "letter" })).toThrow(/what kind of paper/);
      expect(() => preparePaper({ bytes: pdf, filename: "n.pdf", kind: "contract", date: "14/12/2026" })).toThrow(/year-month-day/);
      const paper = preparePaper({
        bytes: pdf,
        filename: "../Delivery note 12.pdf",
        kind: "delivery_note",
        date: "2026-12-12",
        note: " two crates short ",
      });
      expect(paper).toMatchObject({ mime: "application/pdf", kind: "delivery_note", date: "2026-12-12", note: "two crates short" });
      expect(paper.filename).not.toMatch(/[\\/]/);
      const id = await a((s) => addPaper(s, ids.metro!, paper, { userId: "u1" }));
      await expect(a((s) => addPaper(s, "nobody", paper, { userId: "u1" }))).rejects.toThrow(/no longer exists/);
      const list = await a((s) => listPapers(s, ids.metro!));
      expect(list).toMatchObject([{ id, kind: "delivery_note", mime: "application/pdf", size: pdf.byteLength, date: "2026-12-12" }]);
      expect(JSON.stringify(list)).not.toContain("data");
      const file = await a((s) => paperFile(s, id));
      expect(Buffer.from(file!.data).equals(pdf)).toBe(true);
      expect(await a((s) => removePaper(s, id))).toBe(true);
      expect(await a((s) => removePaper(s, id))).toBe(false);
      expect(await a((s) => listPapers(s, ids.metro!))).toEqual([]);
    });
  });
}
