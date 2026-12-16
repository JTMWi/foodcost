import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addCustomer, getSeller, invoiceOf, issueSale, listAccounts, setSeller, setUpBooks, type Account } from "../src/index.ts";
import { BY, NOW, world } from "./setup.ts";

/*
 * The invoice as a document, worked by hand: 200.00 at 21% (VAT 42.00) and 50.00 at 6% (VAT 3.00) is net 250.00, VAT 45.00,
 * total 295.00, with VAT shown per rate. A credit note shows the same lines.
 */
for (const target of TARGETS) {
  describe(`the invoice document on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    let acc: Record<string, Account>;
    let customerId = "";

    beforeAll(async () => {
      ({ db, close } = await world(target));
      await a((s) => setUpBooks(s, {}, NOW));
      acc = Object.fromEntries((await a(listAccounts)).map((x) => [x.code, x]));
      customerId = (await a((s) => addCustomer(s, { name: "Catering Co", vatNumber: "BE0123456789", address: "Rue 1, Brussels" }, NOW))).id;
    }, 60_000);
    afterAll(async () => close());

    it("keeps the seller's details, checks them, and starts empty", async () => {
      expect(await a(getSeller)).toMatchObject({ name: "", vatNumber: "" });
      await expect(a((s) => setSeller(s, { name: "" }))).rejects.toThrow("name of your business");
      await expect(a((s) => setSeller(s, { name: "Bistro", vatNumber: "123" }))).rejects.toThrow("country letters");
      await expect(a((s) => setSeller(s, { name: "Bistro", iban: "nope" }))).rejects.toThrow("bank account");
      const saved = await a((s) =>
        setSeller(s, { name: "Bistro BV", address: "Main St 1, Ghent", vatNumber: "be 0987.654.321", iban: "be68 5390 0754 7034" }, NOW),
      );
      expect(saved).toMatchObject({ vatNumber: "BE0987654321", iban: "BE68539007547034" });
      expect(await a(getSeller)).toEqual(saved);
    });

    it("reads an issued invoice back as a document: lines, VAT per rate, totals, what is open", async () => {
      const sale = await a((s) =>
        issueSale(
          s,
          {
            customerId,
            date: "2027-01-05",
            lines: [
              { accountId: acc["7000"]!.id, netCents: 20000, vatCode: "A", description: "Catering 12 people" },
              { accountId: acc["7002"]!.id, netCents: 5000, vatCode: "C", description: "Bread" },
            ],
          },
          BY,
          NOW,
        ),
      );
      const doc = await a((s) => invoiceOf(s, sale.id));
      expect(doc).toMatchObject({
        kind: "invoice",
        number: "2027/0001",
        sellerComplete: true,
        customer: { name: "Catering Co", vatNumber: "BE0123456789", address: "Rue 1, Brussels" },
        netCents: 25000,
        vatCents: 4500,
        totalCents: 29500,
        openCents: 29500,
      });
      expect(doc.lines).toEqual([
        { description: "Catering 12 people", netCents: 20000, vatCode: "A", vatPercent: 21, vatCents: 4200 },
        { description: "Bread", netCents: 5000, vatCode: "C", vatPercent: 6, vatCents: 300 },
      ]);
      expect(doc.vat).toEqual([
        { code: "A", percent: 21, netCents: 20000, vatCents: 4200 },
        { code: "C", percent: 6, netCents: 5000, vatCents: 300 },
      ]);
      expect(doc.seller.name).toBe("Bistro BV");
    });

    it("shows a credit note with its lines, and never another business's invoice", async () => {
      const credit = await a((s) =>
        issueSale(
          s,
          {
            customerId,
            date: "2027-01-06",
            kind: "credit",
            lines: [{ accountId: acc["7000"]!.id, netCents: 1000, vatCode: "A", description: "Refund" }],
          },
          BY,
          NOW,
        ),
      );
      const doc = await a((s) => invoiceOf(s, credit.id));
      expect(doc).toMatchObject({ kind: "credit", netCents: 1000, vatCents: 210, totalCents: 1210 });
      expect(doc.lines).toEqual([{ description: "Refund", netCents: 1000, vatCode: "A", vatPercent: 21, vatCents: 210 }]);
      await expect(withCompany(db, "b", (s) => invoiceOf(s, credit.id))).rejects.toThrow("does not exist");
    });
  });
}
