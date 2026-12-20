import { describe, expect, it } from "vitest";
import { addressOf, peppolFile, peppolProblems, type InvoiceDocument } from "../src/index.ts";

const doc = (over: Partial<InvoiceDocument> = {}): InvoiceDocument => ({
  kind: "invoice",
  number: "2027-0001",
  date: "2027-02-01",
  dueDate: "2027-03-03",
  seller: {
    name: "Cafe Rose & Co",
    address: "Rue Haute 1\n1000 Brussels",
    vatNumber: "BE 0123.456.749",
    iban: "BE68539007547034",
    email: "hi@rose.example",
    phone: "",
    footer: "",
  },
  sellerComplete: true,
  customer: { name: "Bakkerij Jan", vatNumber: "BE0999999999", address: "Marktplein 5, 9000 Gent" },
  lines: [
    { description: "Catering 6%", netCents: 10000, vatCode: "6", vatPercent: 6, vatCents: 600 },
    { description: "Drinks 21%", netCents: 5000, vatCode: "21", vatPercent: 21, vatCents: 1050 },
  ],
  vat: [
    { code: "6", percent: 6, netCents: 10000, vatCents: 600 },
    { code: "21", percent: 21, netCents: 5000, vatCents: 1050 },
  ],
  netCents: 15000,
  vatCents: 1650,
  totalCents: 16650,
  receivedCents: 0,
  openCents: 16650,
  note: null,
  ...over,
});

describe("addressOf", () => {
  it("reads a street, a postcode and a town", () => {
    expect(addressOf("Rue Haute 1\n1000 Brussels")).toEqual({ street: "Rue Haute 1", postcode: "1000", city: "Brussels" });
    expect(addressOf("Marktplein 5, 9000 Gent")).toEqual({ street: "Marktplein 5", postcode: "9000", city: "Gent" });
  });
  it("gives null for what does not read that way", () => {
    expect(addressOf("Somewhere")).toBeNull();
    expect(addressOf("Street 1\nBrussels")).toBeNull();
    expect(addressOf(null)).toBeNull();
  });
});

describe("peppolFile", () => {
  it("writes an invoice with one tax subtotal per rate", () => {
    expect(peppolProblems(doc())).toEqual([]);
    const { filename, xml } = peppolFile(doc());
    expect(filename).toContain("2027-0001");
    expect(xml).toContain("<Invoice ");
    expect(xml).toContain("<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>");
    expect(xml).toContain('schemeID="0208">0123456749');
    expect(xml).toContain("Cafe Rose &amp; Co");
    expect(xml).toContain('<cbc:TaxAmount currencyID="EUR">16.50</cbc:TaxAmount>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="EUR">166.50</cbc:PayableAmount>');
    expect(xml).toContain("<cbc:BuyerReference>2027-0001</cbc:BuyerReference>");
    expect((xml.match(/<cac:TaxSubtotal>/g) ?? []).length).toBe(2);
  });
  it("writes a credit note as 381", () => {
    const { xml } = peppolFile(doc({ kind: "credit" }), "PO 7");
    expect(xml).toContain("<CreditNote ");
    expect(xml).toContain("<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>");
    expect(xml).toContain("<cbc:BuyerReference>PO 7</cbc:BuyerReference>");
  });
  it("refuses, and says what to fix, instead of writing a file the network would reject", () => {
    const bad = doc({ customer: { name: "Bo", vatNumber: null, address: "Nowhere" } });
    const problems = peppolProblems(bad);
    expect(problems.join(" ")).toContain("Belgian VAT number");
    expect(problems.join(" ")).toContain("address");
    expect(() => peppolFile(bad)).toThrow(/Belgian VAT number/);
  });
  it("refuses a line without VAT and a cent of difference per rate", () => {
    expect(peppolProblems(doc({ vat: [{ code: "0", percent: 0, netCents: 15000, vatCents: 0 }] })).join(" ")).toContain("exemption");
    const off = doc({ vat: [{ code: "21", percent: 21, netCents: 3333, vatCents: 700 }], netCents: 3333, vatCents: 699, totalCents: 4032 });
    expect(peppolProblems(off).join(" ")).toContain("differs");
  });
});
