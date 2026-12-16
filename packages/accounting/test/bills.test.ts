import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  bookBill,
  getSupplierDetails,
  ibanOk,
  invoicePrefill,
  listSuppliers,
  listAccounts,
  listBills,
  listEntries,
  payables,
  payBill,
  sepaFile,
  setSupplierDetails,
  setUpBooks,
  trialBalance,
  type Account,
  type Year,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * Purchases and payables, worked by hand. NOW is 2 January 2027. A bill of 100.00 net at 21% VAT is 121.00: 601 debit 100.00,
 * 411 debit 21.00, 440 credit 121.00. A 6% line of 50.00 adds 3.00 of VAT. A credit note goes the other way round.
 */
const SEALER = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
for (const target of TARGETS) {
  describe(`purchases and payables on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    let acc: Record<string, Account>;
    let year: Year;

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      year = await a((s) => setUpBooks(s, {}, NOW));
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      await admin.kysely
        .insertInto("vendors")
        .values({ id: "v1", company_id: "a", name: "Metro", payment_days: 14, created_at: NOW })
        .execute();
    }, 60_000);
    afterAll(async () => close());

    const bill = (over: Record<string, unknown> = {}) => ({
      vendorName: "Metro",
      number: "F-1",
      date: "2027-01-05",
      lines: [{ accountId: acc["601"]!.id, netCents: 10000, vatCode: "A" }],
      ...over,
    });

    it("books an invoice: costs, VAT to recover and what is owed, due 30 days on without a vendor", async () => {
      const made = await a((s) => bookBill(s, bill(), BY, {}, NOW));
      expect(made).toMatchObject({
        netCents: 10000,
        vatCents: 2100,
        totalCents: 12100,
        paidCents: 0,
        openCents: 12100,
        dueDate: "2027-02-04",
        kind: "invoice",
      });
      const entry = (await a((s) => listEntries(s, { yearId: year.id }))).entries.find((e) => e.id === made.entryId)!;
      expect(entry).toMatchObject({ status: "posted", ref: "PUR/2027/0001", totalCents: 12100, source: "bill" });
      const trial = await a((s) => trialBalance(s, year.id));
      const by = Object.fromEntries(trial.rows.map((r) => [r.code, r.balanceCents]));
      expect(by).toMatchObject({ "601": 10000, "411": 2100, "440": -12100 });
    });

    it("takes the due date from the supplier's payment days, and VAT per line", async () => {
      const made = await a((s) =>
        bookBill(
          s,
          bill({
            vendorId: "v1",
            number: "F-2",
            lines: [
              { accountId: acc["601"]!.id, netCents: 10000, vatCode: "A" },
              { accountId: acc["601"]!.id, netCents: 5000, vatCode: "C" },
            ],
          }),
          BY,
          {},
          NOW,
        ),
      );
      expect(made).toMatchObject({ vatCents: 2400, totalCents: 17400, dueDate: "2027-01-19", vendorId: "v1" });
    });

    it("refuses the same supplier and number twice, unless asked again, and refuses bad input", async () => {
      await expect(a((s) => bookBill(s, bill({ vendorName: "metro" }), BY, {}, NOW))).rejects.toThrow("already booked");
      await a((s) => bookBill(s, bill({ again: true }), BY, {}, NOW));
      await expect(a((s) => bookBill(s, bill({ number: "F-9", lines: [] }), BY, {}, NOW))).rejects.toThrow("at least one line");
      await expect(a((s) => bookBill(s, bill({ number: "F-9", date: "2027-13-01" }), BY, {}, NOW))).rejects.toThrow("date on the invoice");
      await expect(
        a((s) => bookBill(s, bill({ number: "F-9", lines: [{ accountId: acc["601"]!.id, netCents: 1.5, vatCode: "A" }] }), BY, {}, NOW)),
      ).rejects.toThrow("whole cents");
      await expect(a((s) => bookBill(s, bill({ number: "F-9", vatCents: 5000 }), BY, {}, NOW))).rejects.toThrow("does not fit the lines");
      // a year with no books refuses; business b has none
      await expect(b((s) => bookBill(s, bill({ number: "F-9" }), BY, {}, NOW))).rejects.toThrow();
    });

    it("books a credit note the other way round, and keeps the printed VAT within rounding", async () => {
      const credit = await a((s) => bookBill(s, bill({ number: "C-1", kind: "credit", vatCents: 2101 }), BY, {}, NOW));
      expect(credit).toMatchObject({ kind: "credit", totalCents: 12101, vatCents: 2101 });
      const entry = (await a((s) => listEntries(s, { yearId: year.id }))).entries.find((e) => e.id === credit.entryId)!;
      expect(entry.description).toContain("credit note");
    });

    it("pays a bill in parts, the bank entry follows, and an over-payment is refused", async () => {
      const made = await a((s) => bookBill(s, bill({ number: "F-3" }), BY, {}, NOW));
      const part = await a((s) => payBill(s, made.id, { date: "2027-01-20", amountCents: 5000 }, BY, NOW));
      expect(part).toMatchObject({ paidCents: 5000, openCents: 7100 });
      await expect(a((s) => payBill(s, made.id, { date: "2027-01-20", amountCents: 7200 }, BY, NOW))).rejects.toThrow("at most 71.00");
      const done = await a((s) => payBill(s, made.id, { date: "2027-01-21" }, BY, NOW));
      expect(done).toMatchObject({ paidCents: 12100, openCents: 0 });
      await expect(a((s) => payBill(s, made.id, { date: "2027-01-21" }, BY, NOW))).rejects.toThrow("paid already");
      const bank = (await a((s) => trialBalance(s, year.id))).rows.find((r) => r.code === "550")!;
      expect(bank.creditCents).toBe(12100);
      expect((await a((s) => listBills(s, { open: true }))).some((x) => x.id === made.id)).toBe(false);
    });

    it("lists what is owed per supplier by how late it is, credit notes taken off", async () => {
      const out = await a((s) => payables(s, "2027-03-10"));
      const metro = out.rows.find((r) => r.vendorName === "Metro")!;
      // F-1 and its second booking (121.00 each, due 4 Feb: 34 days late), F-2 (174.00, due 19 Jan: 50 days late), so 31 to 60 days; C-1 is 121.01 credit.
      expect(metro).toMatchObject({ current: 0, late30: 0, late60: 12100 + 12100 + 17400, later: 0, creditsCents: 12101 });
      expect(metro.openCents).toBe(12100 + 12100 + 17400 - 12101);
      expect(out.totals.openCents).toBe(metro.openCents);
      expect(await b((s) => payables(s, "2027-03-10"))).toEqual({ rows: [], totals: expect.objectContaining({ openCents: 0 }) });
    });

    it("keeps a supplier's bank account sealed, and only a right number", async () => {
      expect(ibanOk("BE68539007547034")).toBe(true);
      expect(ibanOk("BE68539007547035")).toBe(false);
      await expect(a((s) => setSupplierDetails(s, SEALER, "v1", { iban: "BE00 1234" }, NOW))).rejects.toThrow("not right");
      await a((s) =>
        setSupplierDetails(
          s,
          SEALER,
          "v1",
          { iban: "be68 5390 0754 7034", vatNumber: "BE 0123.456.789", address: "Metrostraat 1, Gent" },
          NOW,
        ),
      );
      expect(await a((s) => getSupplierDetails(s, SEALER, "v1"))).toMatchObject({ iban: "BE68539007547034", vatNumber: "BE0123456789" });
      const raw = await admin.kysely.selectFrom("ledger_supplier_details").selectAll().execute();
      expect(raw[0]!.iban_sealed).not.toContain("5390");
      expect(await a((s) => getSupplierDetails(s, null, "v1"))).toMatchObject({ iban: null, vatNumber: "BE0123456789" });
      expect(await a(listSuppliers)).toEqual([{ id: "v1", name: "Metro", hasIban: true }]);
      expect(await b(listSuppliers)).toEqual([]);
    });

    it("writes a SEPA file with the control sum and clean text", () => {
      const xml = sepaFile({
        debtorName: "Bistro & Co",
        debtorIban: "BE68539007547034",
        date: "2027-02-01",
        messageId: "PAY-1",
        now: NOW,
        payments: [
          { name: "Métro <Gent>", iban: "BE68539007547034", cents: 12100, reference: "F-1", id: "b1" },
          { name: "Bakker", iban: "BE68539007547034", cents: 550, reference: "F-2", id: "b2" },
        ],
      });
      expect(xml).toContain("<NbOfTxs>2</NbOfTxs><CtrlSum>126.50</CtrlSum>");
      expect(xml).toContain("<Nm>Bistro Co</Nm>");
      expect(xml).toContain("<Nm>Metro Gent</Nm>");
      expect(xml).toContain('<InstdAmt Ccy="EUR">5.50</InstdAmt>');
      expect(() => sepaFile({ debtorName: "x", debtorIban: "x", date: "2027-02-01", messageId: "m", payments: [] })).toThrow(
        "at least one bill",
      );
    });

    it("starts a bill from an imported invoice, once", async () => {
      await admin.kysely
        .insertInto("invoices")
        .values({
          id: "i1",
          company_id: "a",
          created_at: NOW,
          created_by: null,
          vendor_id: "v1",
          vendor_name: "Metro",
          filename: "i1.pdf",
          mime: "application/pdf",
          size: 3,
          reader: "builtin",
          data: new Uint8Array([1, 2, 3]),
          invoice_number: "IMP-7",
          invoice_date: "2027-01-08",
          lines: JSON.stringify([
            { qty: 2, unitPrice: 10, total: null },
            { qty: 1, unitPrice: 5.5, total: 5.5 },
          ]),
          applied_at: NOW,
          applied_by: null,
          batch_id: null,
          result: null,
          charges: JSON.stringify([{ description: "Transport", cents: 450 }]),
        })
        .execute();
      const pre = await a((s) => invoicePrefill(s, "i1"));
      expect(pre).toEqual({ vendorId: "v1", vendorName: "Metro", number: "IMP-7", date: "2027-01-08", netCents: 3000, billId: null });
      const made = await a((s) =>
        bookBill(
          s,
          {
            ...bill({
              vendorId: "v1",
              number: pre.number,
              date: pre.date,
              lines: [{ accountId: acc["601"]!.id, netCents: pre.netCents, vatCode: "C" }],
            }),
          },
          BY,
          { source: "invoice", sourceId: "i1" },
          NOW,
        ),
      );
      expect(made).toMatchObject({ source: "invoice", sourceId: "i1", vatCents: 180 });
      expect((await a((s) => invoicePrefill(s, "i1"))).billId).toBe(made.id);
      await expect(a((s) => invoicePrefill(s, "nope"))).rejects.toThrow("not been imported");
      await expect(b((s) => invoicePrefill(s, "i1"))).rejects.toThrow("not been imported");
    });
  });
}
