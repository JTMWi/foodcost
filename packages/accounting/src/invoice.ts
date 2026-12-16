import { InputError, type CompanyScope } from "@foodcost/db";
import { getCustomer, getSale } from "./sales.ts";
import { vatOn, vatPercent } from "./vat.ts";

/*
 * The invoice as a document (ADR 0035, amendment). An invoice or credit note that was issued is read back from the books: who sold,
 * who bought, the lines as they were posted and VAT by rate. Nothing is stored twice, so the document always agrees with the entry.
 * The seller's own details (name, address, VAT number, bank account, a closing line) are typed once and kept as a company setting.
 * Printing, or saving as a PDF, is the browser's; nothing is sent to the customer from here.
 */
export const SELLER_KEY = "books.seller";
export interface Seller {
  name: string;
  address: string;
  vatNumber: string;
  iban: string;
  email: string;
  phone: string;
  /** A line under the invoice, like the payment terms. */
  footer: string;
}
const EMPTY: Seller = { name: "", address: "", vatNumber: "", iban: "", email: "", phone: "", footer: "" };
const LIMITS: Record<keyof Seller, number> = { name: 120, address: 300, vatNumber: 20, iban: 40, email: 120, phone: 40, footer: 300 };

export async function getSeller(scope: CompanyScope): Promise<Seller> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", SELLER_KEY).executeTakeFirst();
  try {
    const parsed = JSON.parse(row?.value ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      (Object.keys(EMPTY) as (keyof Seller)[]).map((k) => [k, typeof parsed[k] === "string" ? (parsed[k] as string) : ""]),
    ) as unknown as Seller;
  } catch {
    return { ...EMPTY };
  }
}

export async function setSeller(scope: CompanyScope, input: Partial<Record<keyof Seller, unknown>>, now = Date.now()): Promise<Seller> {
  const out = { ...EMPTY };
  for (const k of Object.keys(EMPTY) as (keyof Seller)[]) {
    const v = input[k];
    if (v == null || v === "") continue;
    if (typeof v !== "string") throw new InputError("Type text.", k);
    const text = v.trim();
    if (text.length > LIMITS[k]) throw new InputError(`Keep this under ${LIMITS[k]} characters.`, k);
    out[k] = text;
  }
  if (!out.name) throw new InputError("Type the name of your business.", "name");
  out.vatNumber = out.vatNumber.replace(/[\s.]+/g, "").toUpperCase();
  if (out.vatNumber && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(out.vatNumber))
    throw new InputError("Write the VAT number with its country letters, like BE0123456789.", "vatNumber");
  out.iban = out.iban.replace(/\s+/g, "").toUpperCase();
  if (out.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(out.iban)) throw new InputError("That bank account number is not right.", "iban");
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new InputError("That email address is not right.", "email");
  await scope
    .insertInto("company_settings", { key: SELLER_KEY, value: JSON.stringify(out), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: JSON.stringify(out), updated_at: now }))
    .execute();
  return out;
}

export interface InvoiceLine {
  description: string;
  netCents: number;
  vatCode: string;
  vatPercent: number;
  vatCents: number;
}
export interface VatRow {
  code: string;
  percent: number;
  netCents: number;
  vatCents: number;
}
export interface InvoiceDocument {
  kind: "invoice" | "credit";
  number: string;
  date: string;
  dueDate: string;
  seller: Seller;
  /** True when the details a Belgian invoice needs from the seller are all typed. */
  sellerComplete: boolean;
  customer: { name: string; vatNumber: string | null; address: string | null };
  lines: InvoiceLine[];
  vat: VatRow[];
  netCents: number;
  vatCents: number;
  totalCents: number;
  receivedCents: number;
  openCents: number;
  note: string | null;
}

/** The document of an issued invoice or credit note, worked out from its entry. */
export async function invoiceOf(scope: CompanyScope, saleId: string): Promise<InvoiceDocument> {
  const sale = await getSale(scope, saleId);
  const customer = await getCustomer(scope, sale.customerId);
  const seller = await getSeller(scope);
  const credit = sale.kind === "credit";
  const rows = await scope
    .selectFrom("ledger_lines")
    .select(["description", "debit_cents", "credit_cents", "vat_code", "position"])
    .where("entry_id", "=", sale.entryId)
    .orderBy("position")
    .execute();
  const lines: InvoiceLine[] = rows
    .filter((r) => r.vat_code != null)
    .map((r) => {
      const net = Number(credit ? r.debit_cents : r.credit_cents);
      const percent = vatPercent(String(r.vat_code), sale.date) ?? 0;
      return {
        description: r.description ?? "",
        netCents: net,
        vatCode: String(r.vat_code),
        vatPercent: percent,
        vatCents: vatOn(net, percent),
      };
    });
  const byRate = new Map<string, VatRow>();
  for (const l of lines) {
    const row = byRate.get(l.vatCode) ?? { code: l.vatCode, percent: l.vatPercent, netCents: 0, vatCents: 0 };
    row.netCents += l.netCents;
    row.vatCents += l.vatCents;
    byRate.set(l.vatCode, row);
  }
  return {
    kind: sale.kind,
    number: sale.number,
    date: sale.date,
    dueDate: sale.dueDate,
    seller,
    sellerComplete: !!(seller.name && seller.address && seller.vatNumber),
    customer: { name: customer.name, vatNumber: customer.vatNumber, address: customer.address },
    lines,
    vat: [...byRate.values()],
    netCents: sale.netCents,
    vatCents: sale.vatCents,
    totalCents: sale.totalCents,
    receivedCents: sale.receivedCents,
    openCents: sale.openCents,
    note: sale.note,
  };
}
