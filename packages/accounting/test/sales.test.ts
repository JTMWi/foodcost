import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addCustomer,
  archiveCustomer,
  bookTakings,
  getCustomer,
  issueSale,
  listAccounts,
  listCustomers,
  listSales,
  listTakings,
  receivables,
  receiveSale,
  reverseEntry,
  setUpBooks,
  takingsFromTill,
  trialBalance,
  updateCustomer,
  type Account,
  type Year,
} from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * Sales and customers, worked by hand. NOW is 2 January 2027.
 * Takings of 4 January: 121.00 sold at 21% (VAT 21.00, net 100.00) and 112.00 at 12% (VAT 12.00, net 100.00); paid 100.00 in cash and
 * 133.00 by card. So 570 debit 100.00, 580 debit 133.00, 7000 credit 100.00, 7001 credit 100.00, 451 credit 33.00.
 * Invoice: 200.00 at 21% (42.00) and 50.00 at 6% (3.00): net 250.00, VAT 45.00, total 295.00.
 */
const LATER = Date.UTC(2027, 0, 10, 12);
for (const target of TARGETS) {
  describe(`sales and customers on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    let acc: Record<string, Account>;
    let year: Year;
    let customerId: string;

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      year = await a((s) => setUpBooks(s, {}, NOW));
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
    }, 60_000);
    afterAll(async () => close());

    it("keeps customers, checks their details, and archives instead of removing", async () => {
      const c = await a((s) =>
        addCustomer(s, { name: "Catering Co", vatNumber: "be 0123.456.789", email: "a@b.be", paymentDays: 14 }, NOW),
      );
      customerId = c.id;
      expect(c).toMatchObject({ vatNumber: "BE0123456789", paymentDays: 14, archived: false });
      await expect(a((s) => addCustomer(s, { name: "" }, NOW))).rejects.toThrow("customer's name");
      await expect(a((s) => addCustomer(s, { name: "X", email: "nope" }, NOW))).rejects.toThrow("email address");
      await expect(a((s) => addCustomer(s, { name: "X", paymentDays: -1 }, NOW))).rejects.toThrow("0 to 365");
      expect((await a((s) => updateCustomer(s, customerId, { name: "Catering Company", paymentDays: 14 }))).name).toBe("Catering Company");
      expect(await b(listCustomers)).toEqual([]);
      await expect(b((s) => getCustomer(s, customerId))).rejects.toThrow("does not exist");
    });

    it("books takings: VAT taken out of each rate, cash and card to their accounts", async () => {
      const booked = await a((s) =>
        bookTakings(
          s,
          {
            date: "2027-01-04",
            sales: [
              { vatCode: "A", grossCents: 12100 },
              { vatCode: "B", grossCents: 11200 },
            ],
            payments: [
              { method: "cash", cents: 10000 },
              { method: "card", cents: 13300 },
            ],
          },
          BY,
          LATER,
        ),
      );
      expect(booked).toMatchObject({ totalCents: 23300, ref: "SAL/2027/0001" });
      const by = Object.fromEntries((await a((s) => trialBalance(s, year.id))).rows.map((r) => [r.code, r.balanceCents]));
      expect(by).toEqual({ "570": 10000, "580": 13300, "7000": -10000, "7001": -10000, "451": -3300 });
    });

    it("refuses takings that do not add up, a second booking of the same day, and a day not over", async () => {
      const ok = { date: "2027-01-05", sales: [{ vatCode: "A", grossCents: 12100 }] };
      await expect(a((s) => bookTakings(s, { ...ok, payments: [{ method: "cash", cents: 12000 }] }, BY, LATER))).rejects.toThrow(
        "1.00 less",
      );
      await expect(a((s) => bookTakings(s, { ...ok, payments: [{ method: "cash", cents: 12200 }] }, BY, LATER))).rejects.toThrow(
        "1.00 more",
      );
      await expect(
        a((s) => bookTakings(s, { ...ok, date: "2027-01-20", payments: [{ method: "cash", cents: 12100 }] }, BY, LATER)),
      ).rejects.toThrow("before the day is over");
      await expect(
        a((s) =>
          bookTakings(
            s,
            { date: "2027-01-04", sales: [{ vatCode: "A", grossCents: 100 }], payments: [{ method: "cash", cents: 100 }] },
            BY,
            LATER,
          ),
        ),
      ).rejects.toThrow("booked already");
      await expect(
        a((s) => bookTakings(s, { date: "2027-01-01", sales: [{ vatCode: "Z", grossCents: 100 }], payments: [] }, BY, LATER)),
      ).rejects.toThrow("VAT code");
    });

    it("lets a day be booked again after its entry was taken back, and lists the days", async () => {
      const day = (await a((s) => listTakings(s, {})))[0]!;
      expect(day).toMatchObject({ date: "2027-01-04", ref: "SAL/2027/0001", totalCents: 23300, reversed: false });
      await a((s) => reverseEntry(s, day.entryId, { date: "2027-01-04" }, BY, LATER));
      expect((await a((s) => listTakings(s, {})))[0]!.reversed).toBe(true);
      const again = await a((s) =>
        bookTakings(
          s,
          { date: "2027-01-04", sales: [{ vatCode: "C", grossCents: 10600 }], payments: [{ method: "voucher", cents: 10600 }] },
          BY,
          LATER,
        ),
      );
      expect(again.totalCents).toBe(10600);
      // 106.00 at 6%: VAT 6.00, net 100.00, all of it on the clearing account.
      const by = Object.fromEntries((await a((s) => trialBalance(s, year.id))).rows.map((r) => [r.code, r.balanceCents]));
      expect(by["7002"]).toBe(-10000);
      expect(by["580"]).toBe(13300 - 13300 + 10600);
    });

    it("reads a day's figures from the till's closed sales, refunds taken off, and not training", async () => {
      const ev = (id: string, p: object, training = 0) => ({
        id,
        company_id: "a",
        site_id: null,
        device_id: null,
        device_seq: null,
        user_id: null,
        type: "till.sale",
        business_date: "2027-01-06",
        training,
        payload: JSON.stringify(p),
        at: NOW,
        recorded_at: NOW,
      });
      await admin.kysely
        .insertInto("events")
        .values([
          ev("t1", { kind: "sale", lines: [{ totalCents: 12100, vatCode: "A" }], payments: [{ method: "card", amountCents: 12100 }] }),
          ev("t2", { kind: "refund", lines: [{ totalCents: 2100, vatCode: "A" }], payments: [{ method: "card", amountCents: 2100 }] }),
          ev("t3", { kind: "sale", lines: [{ totalCents: 999, vatCode: "A" }], payments: [{ method: "cash", amountCents: 999 }] }, 1),
        ])
        .execute();
      expect(await a((s) => takingsFromTill(s, "2027-01-06"))).toEqual({
        date: "2027-01-06",
        tickets: 2,
        sales: [{ vatCode: "A", grossCents: 10000 }],
        payments: [{ method: "card", cents: 10000 }],
      });
      expect(await b((s) => takingsFromTill(s, "2027-01-06"))).toMatchObject({ tickets: 0, sales: [], payments: [] });
    });

    const invoice = (over: Record<string, unknown> = {}) => ({
      customerId,
      date: "2027-01-05",
      lines: [
        { accountId: acc["7000"]!.id, netCents: 20000, vatCode: "A" },
        { accountId: acc["7002"]!.id, netCents: 5000, vatCode: "C" },
      ],
      ...over,
    });

    it("issues numbered invoices without gaps: totals, due date from the customer, a credit note after", async () => {
      const first = await a((s) => issueSale(s, invoice(), BY, NOW));
      expect(first).toMatchObject({
        number: "2027/0001",
        netCents: 25000,
        vatCents: 4500,
        totalCents: 29500,
        openCents: 29500,
        dueDate: "2027-01-19",
        kind: "invoice",
      });
      const second = await a((s) => issueSale(s, invoice({ dueDate: "2027-03-01" }), BY, NOW));
      expect(second).toMatchObject({ number: "2027/0002", dueDate: "2027-03-01" });
      const credit = await a((s) =>
        issueSale(s, invoice({ kind: "credit", lines: [{ accountId: acc["7000"]!.id, netCents: 1000, vatCode: "A" }] }), BY, NOW),
      );
      expect(credit).toMatchObject({ number: "2027/0003", kind: "credit", totalCents: 1210 });
      const by = Object.fromEntries((await a((s) => trialBalance(s, year.id))).rows.map((r) => [r.code, r.balanceCents]));
      expect(by["400"]).toBe(29500 + 29500 - 1210);
    });

    it("refuses an unknown or archived customer, an empty invoice and a year with no books", async () => {
      await expect(a((s) => issueSale(s, invoice({ customerId: "nope" }), BY, NOW))).rejects.toThrow("customer does not exist");
      await expect(a((s) => issueSale(s, invoice({ lines: [] }), BY, NOW))).rejects.toThrow("at least one line");
      await expect(a((s) => issueSale(s, invoice({ date: "2031-01-01" }), BY, NOW))).rejects.toThrow("No financial year");
      await expect(b((s) => issueSale(s, invoice(), BY, NOW))).rejects.toThrow();
      const other = await a((s) => addCustomer(s, { name: "Old client" }, NOW));
      await a((s) => archiveCustomer(s, other.id, true, NOW));
      await expect(a((s) => issueSale(s, invoice({ customerId: other.id }), BY, NOW))).rejects.toThrow("archived");
    });

    it("takes money received in parts, and shows what customers owe by lateness", async () => {
      const [newest] = await a((s) => listSales(s, {}));
      const first = (await a((s) => listSales(s, {}))).find((x) => x.number === "2027/0001")!;
      const part = await a((s) => receiveSale(s, first.id, { date: "2027-01-08", amountCents: 10000 }, BY, LATER));
      expect(part).toMatchObject({ receivedCents: 10000, openCents: 19500 });
      await expect(a((s) => receiveSale(s, first.id, { date: "2027-01-08", amountCents: 19600 }, BY, LATER))).rejects.toThrow(
        "at most 195.00",
      );
      expect(newest!.number).toBe("2027/0003");
      // On 1 March: invoice 1 (195.00 open) was due 19 Jan = 41 days late; invoice 2 (295.00) is due 1 Mar = current; the credit note (12.10) comes off.
      const owed = await a((s) => receivables(s, "2027-03-01"));
      expect(owed.rows).toEqual([
        {
          customerName: "Catering Company",
          openCents: 19500 + 29500 - 1210,
          current: 29500,
          late30: 0,
          late60: 19500,
          later: 0,
          creditsCents: 1210,
          invoices: 3,
        },
      ]);
      const done = await a((s) => receiveSale(s, first.id, { date: "2027-01-09" }, BY, LATER));
      expect(done.openCents).toBe(0);
      await expect(a((s) => receiveSale(s, first.id, { date: "2027-01-09" }, BY, LATER))).rejects.toThrow("settled already");
      expect((await a((s) => listSales(s, { open: true }))).map((x) => x.number)).toEqual(["2027/0003", "2027/0002"]);
    });
  });
}
