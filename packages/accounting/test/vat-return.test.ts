import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addCustomer,
  bookBill,
  bookTakings,
  fileVatReturn,
  intervatFile,
  issueSale,
  listAccounts,
  listVatReturns,
  periodOf,
  setUpBooks,
  trialBalance,
  vatDigits,
  vatReturn,
  type Account,
  type Year,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * The VAT return, worked by hand for January 2027.
 * Purchases: a bill of 100.00 net at 21% (81 = 100.00, VAT 21.00) and a credit note of 10.00 net (85 = 10.00, VAT 2.10 back).
 * Sales: an invoice of 200.00 at 21% and 50.00 at 6% (03 = 200.00, 01 = 50.00, VAT 42.00 + 3.00), a credit note of 10.00 at 21% (49 = 10.00,
 * VAT 2.10 to recover), and the takings of 4 January (121.00 at 21%, 112.00 at 12%: 03 += 100.00, 02 = 100.00, VAT 21.00 + 12.00).
 * So 54 = 78.00, 64 = 2.10, 59 = 21.00, 63 = 2.10: 71 = (78.00 + 2.10) - (21.00 + 2.10) = 57.00.
 */
const FEB = Date.UTC(2027, 1, 5, 12);
for (const target of TARGETS) {
  describe(`the VAT return on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    let acc: Record<string, Account>;
    let year: Year;

    beforeAll(async () => {
      ({ db, close } = await world(target));
      year = await a((s) => setUpBooks(s, {}, NOW));
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      const bill = (over: Record<string, unknown>) => ({
        vendorName: "Metro",
        number: "F-1",
        date: "2027-01-05",
        lines: [{ accountId: acc["601"]!.id, netCents: 10000, vatCode: "A" }],
        ...over,
      });
      await a((s) => bookBill(s, bill({}), BY, {}, NOW));
      await a((s) =>
        bookBill(
          s,
          bill({ number: "C-1", kind: "credit", lines: [{ accountId: acc["601"]!.id, netCents: 1000, vatCode: "A" }] }),
          BY,
          {},
          NOW,
        ),
      );
      const customer = await a((s) => addCustomer(s, { name: "Catering Co" }, NOW));
      const invoice = (over: Record<string, unknown>) => ({
        customerId: customer.id,
        date: "2027-01-06",
        lines: [
          { accountId: acc["7000"]!.id, netCents: 20000, vatCode: "A" },
          { accountId: acc["7002"]!.id, netCents: 5000, vatCode: "C" },
        ],
        ...over,
      });
      await a((s) => issueSale(s, invoice({}), BY, NOW));
      await a((s) =>
        issueSale(s, invoice({ kind: "credit", lines: [{ accountId: acc["7000"]!.id, netCents: 1000, vatCode: "A" }] }), BY, NOW),
      );
      await a((s) =>
        bookTakings(
          s,
          {
            date: "2027-01-04",
            sales: [
              { vatCode: "A", grossCents: 12100 },
              { vatCode: "B", grossCents: 11200 },
            ],
            payments: [{ method: "card", cents: 23300 }],
          },
          BY,
          FEB,
        ),
      );
    }, 60_000);
    afterAll(async () => close());

    it("takes a month or a quarter, and nothing else", () => {
      expect(periodOf({ year: 2027, month: 2 })).toMatchObject({ from: "2027-02-01", to: "2027-02-28", kind: "month" });
      expect(periodOf({ year: 2028, month: 2 }).to).toBe("2028-02-29");
      expect(periodOf({ year: 2027, quarter: 4 })).toMatchObject({ from: "2027-10-01", to: "2027-12-31", kind: "quarter" });
      expect(() => periodOf({ year: 2027 })).toThrow("month");
      expect(() => periodOf({ year: 2027, month: 13 })).toThrow("month");
      expect(() => periodOf({ year: 2027, month: 1, quarter: 1 })).toThrow("not both");
    });

    it("works the grids out of the posted lines, credit notes in their own grids", async () => {
      const r = await a((s) => vatReturn(s, { year: 2027, month: 1 }));
      expect(r.grids).toEqual({
        "01": 5000,
        "02": 10000,
        "03": 30000,
        "49": 1000,
        "54": 7800,
        "59": 2100,
        "63": 210,
        "64": 210,
        "71": 5700,
        "72": 0,
        "81": 10000,
        "85": 1000,
      });
      expect(r.check).toEqual({ expected54Cents: 7800, differenceCents: 0 });
      expect(r.filed).toBeNull();
      expect(r.withoutCode).toBe(0);
      // A different month is empty; the other business has nothing.
      expect((await a((s) => vatReturn(s, { year: 2027, month: 2 }))).grids).toEqual({ "71": 0, "72": 0 });
      expect((await a((s) => vatReturn(s, { year: 2027, quarter: 1 }))).grids["71"]).toBe(5700);
    });

    it("writes the file for Intervat as ISO-8859-1 bytes, with the grids in order, and refuses a missing declarant", async () => {
      const r = await a((s) => vatReturn(s, { year: 2027, quarter: 1 }));
      const file = intervatFile(r, {
        vatNumber: "BE 0123.456.789",
        name: "Café Müller & Co",
        street: "Rue 1",
        postCode: "1000",
        city: "Bruxelles",
        email: "a@b.be",
        phone: "+3221234567",
      });
      const text = Buffer.from(file).toString("latin1");
      expect(text).toContain('encoding="ISO-8859-1"');
      expect(text).toContain("<VATNumber>0123456789</VATNumber>");
      expect(text).toContain("Café Müller &amp; Co");
      expect(Buffer.from(file).includes(Buffer.from([0xe9]))).toBe(true);
      expect(text).toContain("<ns2:Quarter>1</ns2:Quarter>");
      expect(text).toContain('<ns2:Amount GridNumber="71">57.00</ns2:Amount>');
      expect(text.indexOf('GridNumber="01"')).toBeLessThan(text.indexOf('GridNumber="54"'));
      expect(() => intervatFile(r, { vatNumber: "123" })).toThrow("VAT number");
      expect(() => intervatFile(r, { vatNumber: "0123456789" })).toThrow("Fill in");
      expect(vatDigits("BE0123456789")).toBe("0123456789");
      expect(vatDigits("123456789")).toBe("0123456789");
    });

    it("keeps a filing once, settles the VAT accounts on the last day, and refuses a period not over", async () => {
      await expect(a((s) => fileVatReturn(s, { year: 2027, month: 1, filedOn: "2027-01-20" }, BY, NOW))).rejects.toThrow("not over");
      await expect(a((s) => fileVatReturn(s, { year: 2027, month: 1, filedOn: "no" }, BY, FEB))).rejects.toThrow("day you filed");
      const filed = await a((s) => fileVatReturn(s, { year: 2027, month: 1, filedOn: "2027-02-04", note: "on time" }, BY, FEB));
      expect(filed).toMatchObject({ from: "2027-01-01", to: "2027-01-31", dueCents: 5700, note: "on time" });
      expect(filed.entryId).not.toBeNull();
      // 451 moved 78.00 - 2.10 = 75.90 (debit), 411 moved 21.00 - 2.10 = 18.90 (credit): 450 is owed 57.00.
      const trial = (await a((s) => trialBalance(s, year.id))).rows;
      expect(trial.find((r) => r.code === "450")).toMatchObject({ creditCents: 5700 });
      expect(trial.find((r) => r.code === "451")!.balanceCents).toBe(0);
      expect(trial.find((r) => r.code === "411")!.balanceCents).toBe(0);
      const after = await a((s) => vatReturn(s, { year: 2027, month: 1 }));
      expect(after.filed).toMatchObject({ dueCents: 5700, filedOn: "2027-02-04" });
      expect(after.grids["71"]).toBe(5700);
      expect(after.grids["54"]).toBe(7800);
      await expect(a((s) => fileVatReturn(s, { year: 2027, month: 1, filedOn: "2027-02-04" }, BY, FEB))).rejects.toThrow("filed already");
      expect(await a(listVatReturns)).toHaveLength(1);
      expect(await b(listVatReturns)).toEqual([]);
    });
  });
}
