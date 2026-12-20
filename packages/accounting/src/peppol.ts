import { InputError, type CompanyScope } from "@foodcost/db";
import { invoiceOf, type InvoiceDocument } from "./invoice.ts";

/*
 * The Peppol file of an issued invoice or credit note (ADR 0035, amendment "Peppol file"). Written from the same document the printed
 * invoice is read from, as Peppol BIS Billing 3.0 in UBL 2.1, for the person to download and hand to their Peppol access point. Foodcost
 * sends nothing and is no access point. The file is made only when everything Peppol asks for is there: it refuses, and says what to
 * fix, rather than write a file the network would reject. It has NOT been run through the official validation rules (see the ADR).
 */
const CUSTOMIZATION = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
const PROFILE = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

const esc = (s: string) =>
  s
    .replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const amount = (cents: number) => (cents / 100).toFixed(2);

export interface Address {
  street: string;
  postcode: string;
  city: string;
}
/** "Rue Haute 1" on the first lines and "1000 Brussels" on the last: the street, the postcode and the town. Null when it does not read that way. */
export function addressOf(text: string | null | undefined): Address | null {
  const lines = String(text ?? "")
    .split(/\r?\n|,\s*(?=\d{4}\s)/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const last = /^(\d{4})\s+(.+)$/.exec(lines[lines.length - 1]!);
  if (!last) return null;
  return { street: lines.slice(0, -1).join(", "), postcode: last[1]!, city: last[2]! };
}

/** A Belgian VAT number "BE0123456789" and the enterprise number Peppol uses for it (scheme 0208): the ten digits. */
function endpointOf(vat: string): { scheme: string; id: string } | null {
  const v = vat.replace(/[\s.]+/g, "").toUpperCase();
  const be = /^BE(\d{10})$/.exec(v);
  return be ? { scheme: "0208", id: be[1]! } : null;
}

export interface PeppolFile {
  filename: string;
  xml: string;
}

/** The problems that keep this document from becoming a Peppol file; empty when it can be made. */
export function peppolProblems(doc: InvoiceDocument): string[] {
  const out: string[] = [];
  if (!doc.seller.name) out.push("Type the name of your business under the seller's details.");
  if (!addressOf(doc.seller.address))
    out.push("Write your address with the street on the first line and the postcode and town on the last, like 1000 Brussels.");
  if (!endpointOf(doc.seller.vatNumber))
    out.push("Peppol files need your Belgian VAT number, like BE0123456789, under the seller's details.");
  if (!doc.customer.name) out.push("The customer needs a name.");
  if (!addressOf(doc.customer.address))
    out.push("Write the customer's address with the street on the first line and the postcode and town on the last.");
  if (!endpointOf(doc.customer.vatNumber ?? ""))
    out.push("The customer needs a Belgian VAT number, like BE0123456789, to receive a Peppol file.");
  if (!doc.lines.length) out.push("The invoice has no lines.");
  for (const r of doc.vat)
    if (!(r.percent > 0)) out.push("A line without VAT can't be written yet: it needs an exemption reason, which is not built.");
  const rated = doc.vat.map((r) => ({ ...r, taxCents: Math.round((r.netCents * r.percent) / 100) }));
  const vat = rated.reduce((s, r) => s + r.taxCents, 0);
  if (!out.length && doc.netCents + vat !== doc.totalCents)
    out.push(
      `The VAT on the invoice (${amount(doc.vatCents)}) differs by ${Math.abs(vat - doc.vatCents)} cent from the VAT per rate the Peppol network checks (${amount(vat)}). Issue the invoice again with the amounts changed by a cent.`,
    );
  return [...new Set(out)];
}

const party = (
  tag: "AccountingSupplierParty" | "AccountingCustomerParty",
  p: { name: string; address: Address; vat: string; email: string },
) => {
  const ep = endpointOf(p.vat)!;
  return `  <cac:${tag}>
    <cac:Party>
      <cbc:EndpointID schemeID="${ep.scheme}">${ep.id}</cbc:EndpointID>
      <cac:PartyName><cbc:Name>${esc(p.name)}</cbc:Name></cac:PartyName>
      <cac:PostalAddress>
        <cbc:StreetName>${esc(p.address.street)}</cbc:StreetName>
        <cbc:CityName>${esc(p.address.city)}</cbc:CityName>
        <cbc:PostalZone>${esc(p.address.postcode)}</cbc:PostalZone>
        <cac:Country><cbc:IdentificationCode>BE</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${esc(p.vat.replace(/[\s.]+/g, "").toUpperCase())}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${esc(p.name)}</cbc:RegistrationName>
        <cbc:CompanyID schemeID="${ep.scheme}">${ep.id}</cbc:CompanyID>
      </cac:PartyLegalEntity>${p.email ? `\n      <cac:Contact><cbc:ElectronicMail>${esc(p.email)}</cbc:ElectronicMail></cac:Contact>` : ""}
    </cac:Party>
  </cac:${tag}>`;
};

/** The UBL 2.1 text of the document, or the problems that stop it. `reference` is the customer's own reference (Peppol asks for one); the invoice number stands in. */
export function peppolFile(doc: InvoiceDocument, reference?: string | null): PeppolFile {
  const problems = peppolProblems(doc);
  if (problems.length) throw new InputError(problems.join(" "), "peppol");
  const credit = doc.kind === "credit";
  const root = credit ? "CreditNote" : "Invoice";
  const lineTag = credit ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = credit ? "CreditedQuantity" : "InvoicedQuantity";
  const rated = doc.vat.map((r) => ({ ...r, taxCents: Math.round((r.netCents * r.percent) / 100) }));
  const vat = rated.reduce((s, r) => s + r.taxCents, 0);
  const seller = {
    name: doc.seller.name,
    address: addressOf(doc.seller.address)!,
    vat: doc.seller.vatNumber,
    email: doc.seller.email,
  };
  const buyer = { name: doc.customer.name, address: addressOf(doc.customer.address)!, vat: doc.customer.vatNumber!, email: "" };
  const lines = doc.lines
    .map(
      (l, i) => `  <cac:${lineTag}>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:${qtyTag} unitCode="C62">1</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="EUR">${amount(l.netCents)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${esc((l.description || "Item").slice(0, 200))}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${l.vatPercent}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${amount(l.netCents)}</cbc:PriceAmount></cac:Price>
  </cac:${lineTag}>`,
    )
    .join("\n");
  const subtotals = rated
    .map(
      (r) => `    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${amount(r.netCents)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${amount(r.taxCents)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${r.percent}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>`,
    )
    .join("\n");
  const payment = doc.seller.iban
    ? `  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>
    <cbc:PaymentID>${esc(doc.number)}</cbc:PaymentID>
    <cac:PayeeFinancialAccount><cbc:ID>${esc(doc.seller.iban)}</cbc:ID></cac:PayeeFinancialAccount>
  </cac:PaymentMeans>`
    : `  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>1</cbc:PaymentMeansCode>
  </cac:PaymentMeans>`;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${CUSTOMIZATION}</cbc:CustomizationID>
  <cbc:ProfileID>${PROFILE}</cbc:ProfileID>
  <cbc:ID>${esc(doc.number)}</cbc:ID>
  <cbc:IssueDate>${doc.date}</cbc:IssueDate>${credit ? "" : `\n  <cbc:DueDate>${doc.dueDate}</cbc:DueDate>`}
  <cbc:${credit ? "CreditNoteTypeCode>381</cbc:CreditNoteTypeCode" : "InvoiceTypeCode>380</cbc:InvoiceTypeCode"}>${
    doc.note ? `\n  <cbc:Note>${esc(doc.note.slice(0, 300))}</cbc:Note>` : ""
  }
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>${esc((reference ?? "").trim() || doc.number)}</cbc:BuyerReference>
${party("AccountingSupplierParty", seller)}
${party("AccountingCustomerParty", buyer)}
${payment}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">${amount(vat)}</cbc:TaxAmount>
${subtotals}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">${amount(doc.netCents)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">${amount(doc.netCents)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${amount(doc.netCents + vat)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">${amount(doc.netCents + vat)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${lines}
</${root}>
`;
  return { filename: `${credit ? "creditnote" : "invoice"}-${doc.number.replace(/[^\w.-]+/g, "_")}.xml`, xml };
}

/** The file of an issued invoice or credit note, or an `InputError` that says what to fix. */
export async function peppolOf(scope: CompanyScope, saleId: string, reference?: string | null): Promise<PeppolFile> {
  return peppolFile(await invoiceOf(scope, saleId), reference);
}
