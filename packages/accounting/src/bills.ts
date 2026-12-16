import { randomUUID } from "node:crypto";
import { InputError, type CompanyScope, type Sealer } from "@foodcost/db";
import { createDraft, postEntry } from "./books.ts";
import { addDays, isIsoDate } from "./dates.ts";
import { vatOn, vatPercent, isVatCode } from "./vat.ts";

/*
 * Purchases and payables (ADR 0035, phase 2). A bill is a supplier's invoice or credit note, booked in the purchase journal
 * the moment it is entered: costs on the accounts the person chose, the VAT to recover on 411 and what is owed on 440. The
 * entry is locked like any other; the bill row only adds the due date and what was paid. A payment is a bank entry of its own.
 * Nothing here knows food costing: a bill from an imported invoice carries its id and the numbers the importer read.
 */
export const SUPPLIERS_CODE = "440";
export const INPUT_VAT_CODE = "411";
export const BANK_CODE = "550";
const DEFAULT_DAYS = 30;
const NUMBER_MAX = 60;
const NAME_MAX = 120;

export interface BillLineInput {
  accountId?: unknown;
  /** Net amount in whole cents. */
  netCents?: unknown;
  /** A VAT code (A, B, C, D or X). */
  vatCode?: unknown;
  description?: unknown;
}
export interface BillInput {
  vendorId?: unknown;
  vendorName?: unknown;
  number?: unknown;
  date?: unknown;
  dueDate?: unknown;
  /** "invoice" (the default) or "credit". */
  kind?: unknown;
  lines?: unknown;
  /** The VAT as printed, when it differs from the worked-out one by rounding. */
  vatCents?: unknown;
  /** Book it again although the same supplier and number are here. */
  again?: unknown;
}
export interface BillOrigin {
  source?: string;
  sourceId?: string | null;
}
export interface Bill {
  id: string;
  vendorId: string | null;
  vendorName: string;
  number: string;
  date: string;
  dueDate: string;
  kind: "invoice" | "credit";
  netCents: number;
  vatCents: number;
  totalCents: number;
  paidCents: number;
  openCents: number;
  entryId: string;
  source: string;
  sourceId: string | null;
  createdAt: number;
}

const whole = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x > 0 && x <= 100_000_000_000;
const row = (r: {
  id: string;
  vendor_id: string | null;
  vendor_name: string;
  number: string;
  bill_date: string;
  due_date: string;
  kind: string;
  net_cents: number;
  vat_cents: number;
  total_cents: number;
  paid_cents: number;
  entry_id: string;
  source: string;
  source_id: string | null;
  created_at: number;
}): Bill => ({
  id: r.id,
  vendorId: r.vendor_id,
  vendorName: r.vendor_name,
  number: r.number,
  date: r.bill_date,
  dueDate: r.due_date,
  kind: r.kind === "credit" ? "credit" : "invoice",
  netCents: Number(r.net_cents),
  vatCents: Number(r.vat_cents),
  totalCents: Number(r.total_cents),
  paidCents: Number(r.paid_cents),
  openCents: Number(r.total_cents) - Number(r.paid_cents),
  entryId: r.entry_id,
  source: r.source,
  sourceId: r.source_id,
  createdAt: Number(r.created_at),
});

async function accountByCode(scope: CompanyScope, code: string): Promise<string> {
  const a = (await scope.selectFrom("ledger_accounts").select(["id", "archived_at"]).where("code", "=", code).execute())[0];
  if (!a || a.archived_at != null) throw new InputError(`Account ${code} is missing. Add it under Accounts first.`);
  return a.id;
}
async function journalOfKind(scope: CompanyScope, kind: string): Promise<string> {
  const j = (
    await scope.selectFrom("ledger_journals").select(["id", "archived_at"]).where("kind", "=", kind).orderBy("code").execute()
  ).find((x) => x.archived_at == null);
  if (!j) throw new InputError(`There is no ${kind} journal. Set up the books first.`);
  return j.id;
}

/** Books a supplier's invoice or credit note: the entry is made and posted, and the bill is kept for the payables list. */
export async function bookBill(
  scope: CompanyScope,
  input: BillInput,
  by: { userId: string },
  origin: BillOrigin = {},
  now = Date.now(),
): Promise<Bill> {
  const vendorName = typeof input.vendorName === "string" ? input.vendorName.trim() : "";
  if (!vendorName) throw new InputError("Write the supplier's name.", "vendorName");
  if (vendorName.length > NAME_MAX) throw new InputError(`Keep the supplier's name under ${NAME_MAX} characters.`, "vendorName");
  const number = typeof input.number === "string" ? input.number.trim() : "";
  if (!number) throw new InputError("Write the invoice number.", "number");
  if (number.length > NUMBER_MAX) throw new InputError(`Keep the invoice number under ${NUMBER_MAX} characters.`, "number");
  if (!isIsoDate(input.date)) throw new InputError("Choose the date on the invoice.", "date");
  const date = input.date;
  const kind = input.kind === "credit" ? "credit" : "invoice";
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new InputError("Add at least one line.", "lines");
  if (input.lines.length > 50) throw new InputError("A bill has at most 50 lines.", "lines");

  let vendorId: string | null = null;
  let days = DEFAULT_DAYS;
  if (typeof input.vendorId === "string" && input.vendorId) {
    const v = (await scope.selectFrom("vendors").select(["id", "payment_days"]).where("id", "=", input.vendorId).execute())[0];
    if (!v) throw new InputError("That supplier does not exist.", "vendorId");
    vendorId = v.id;
    if (v.payment_days != null) days = Number(v.payment_days);
  }
  if (input.dueDate != null && input.dueDate !== "" && !isIsoDate(input.dueDate)) throw new InputError("Choose a due date.", "dueDate");
  const dueDate = typeof input.dueDate === "string" && input.dueDate ? input.dueDate : addDays(date, days);

  const twice = await scope.selectFrom("ledger_bills").select(["id", "vendor_name"]).where("number", "=", number).execute();
  if (!input.again && twice.some((b) => b.vendor_name.toLowerCase() === vendorName.toLowerCase())) {
    throw new InputError(`An invoice ${number} from ${vendorName} is already booked.`, "number");
  }

  let net = 0;
  let vat = 0;
  const costLines = (input.lines as BillLineInput[]).map((raw, i) => {
    const n = i + 1;
    const l = raw ?? {};
    if (typeof l.accountId !== "string" || !l.accountId) throw new InputError(`Line ${n}: choose an account.`, "lines");
    if (!whole(l.netCents)) throw new InputError(`Line ${n}: the amount is whole cents above 0.`, "lines");
    const code = l.vatCode == null || l.vatCode === "" ? "X" : l.vatCode;
    if (!isVatCode(code)) throw new InputError(`Line ${n}: that VAT code does not exist.`, "lines");
    const pct = vatPercent(code, date);
    if (pct == null) throw new InputError(`Line ${n}: VAT code ${code} did not exist on ${date}.`, "lines");
    net += l.netCents;
    vat += vatOn(l.netCents, pct);
    const text = typeof l.description === "string" ? l.description.trim().slice(0, 200) : "";
    return { accountId: l.accountId, cents: l.netCents, vatCode: code, description: text || null };
  });
  if (input.vatCents != null) {
    if (typeof input.vatCents !== "number" || !Number.isInteger(input.vatCents) || input.vatCents < 0) {
      throw new InputError("The VAT is whole cents, not below 0.", "vatCents");
    }
    // Printed VAT may differ from the worked-out one by what rounding does, a cent per line at most.
    if (Math.abs(input.vatCents - vat) > costLines.length + 1) {
      throw new InputError(`The VAT does not fit the lines: they give ${(vat / 100).toFixed(2)}.`, "vatCents");
    }
    vat = input.vatCents;
  }
  const total = net + vat;

  const suppliers = await accountByCode(scope, SUPPLIERS_CODE);
  const inputVat = vat > 0 ? await accountByCode(scope, INPUT_VAT_CODE) : null;
  const credit = kind === "credit";
  const id = randomUUID();
  const lines = [
    ...costLines.map((l) => ({
      accountId: l.accountId,
      debitCents: credit ? 0 : l.cents,
      creditCents: credit ? l.cents : 0,
      vatCode: l.vatCode,
      description: l.description,
    })),
    ...(inputVat ? [{ accountId: inputVat, debitCents: credit ? 0 : vat, creditCents: credit ? vat : 0 }] : []),
    { accountId: suppliers, debitCents: credit ? total : 0, creditCents: credit ? 0 : total },
  ];
  const draft = await createDraft(
    scope,
    {
      journalId: await journalOfKind(scope, "purchase"),
      date,
      description: `${vendorName} ${number}${credit ? " (credit note)" : ""}`,
      lines,
    },
    by,
    now,
    { source: "bill", sourceId: id },
  );
  const posted = await postEntry(scope, draft.id, by, now);
  await scope
    .insertInto("ledger_bills", {
      id,
      vendor_id: vendorId,
      vendor_name: vendorName,
      number,
      bill_date: date,
      due_date: dueDate,
      kind,
      net_cents: net,
      vat_cents: vat,
      total_cents: total,
      paid_cents: 0,
      entry_id: posted.id,
      source: origin.source ?? "manual",
      source_id: origin.sourceId ?? null,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  return getBill(scope, id);
}

export async function getBill(scope: CompanyScope, id: string): Promise<Bill> {
  const r = (await scope.selectFrom("ledger_bills").selectAll().where("id", "=", id).execute())[0];
  if (!r) throw new InputError("That bill does not exist.");
  return row(r);
}

export interface BillFilter {
  open?: boolean;
  vendorName?: string;
}
/** Bills, those due first. */
export async function listBills(scope: CompanyScope, f: BillFilter = {}): Promise<Bill[]> {
  let q = scope.selectFrom("ledger_bills").selectAll();
  if (f.vendorName) q = q.where("vendor_name", "=", f.vendorName);
  const rows = await q.orderBy("due_date").orderBy("id").limit(1000).execute();
  const bills = rows.map(row);
  return f.open ? bills.filter((b) => b.openCents > 0) : bills;
}

export interface PaymentInput {
  date?: unknown;
  amountCents?: unknown;
}
/** Records a payment (or, for a credit note, a refund received) in the bank journal and on the bill. */
export async function payBill(
  scope: CompanyScope,
  billId: string,
  input: PaymentInput,
  by: { userId: string },
  now = Date.now(),
): Promise<Bill> {
  return (await payBillEntry(scope, billId, input, by, now)).bill;
}
/** The same, and says which entry holds the payment (a bank line that is booked against a bill keeps it). */
export async function payBillEntry(
  scope: CompanyScope,
  billId: string,
  input: PaymentInput,
  by: { userId: string },
  now = Date.now(),
): Promise<{ bill: Bill; entryId: string }> {
  const bill = await getBill(scope, billId);
  if (bill.openCents <= 0) throw new InputError("That bill is paid already.");
  if (!isIsoDate(input.date)) throw new InputError("Choose the day of the payment.", "date");
  const amount = input.amountCents == null ? bill.openCents : input.amountCents;
  if (!whole(amount) || amount > bill.openCents) {
    throw new InputError(`Pay a whole amount above 0 and at most ${(bill.openCents / 100).toFixed(2)}.`, "amountCents");
  }
  const suppliers = await accountByCode(scope, SUPPLIERS_CODE);
  const bank = await accountByCode(scope, BANK_CODE);
  const credit = bill.kind === "credit";
  const draft = await createDraft(
    scope,
    {
      journalId: await journalOfKind(scope, "bank"),
      date: input.date,
      description: `${credit ? "Refund from" : "Payment to"} ${bill.vendorName}, ${bill.number}`,
      lines: [
        { accountId: suppliers, debitCents: credit ? 0 : amount, creditCents: credit ? amount : 0 },
        { accountId: bank, debitCents: credit ? amount : 0, creditCents: credit ? 0 : amount },
      ],
    },
    by,
    now,
    { source: "bill-payment", sourceId: billId },
  );
  const posted = await postEntry(scope, draft.id, by, now);
  await scope
    .insertInto("ledger_bill_payments", {
      id: randomUUID(),
      bill_id: billId,
      entry_id: posted.id,
      date: input.date,
      amount_cents: amount,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  await scope
    .updateTable("ledger_bills")
    .set({ paid_cents: bill.paidCents + amount })
    .where("id", "=", billId)
    .execute();
  return { bill: await getBill(scope, billId), entryId: posted.id };
}

export interface PayableRow {
  vendorName: string;
  /** What is open, invoices less credit notes. */
  openCents: number;
  current: number;
  late30: number;
  late60: number;
  later: number;
  creditsCents: number;
  bills: number;
}
/** What is owed to each supplier on a day, by how late it is: `current` (not yet due), `late30` (1 to 30 days), `late60` (31 to 60), `later`. */
export async function payables(
  scope: CompanyScope,
  today: string,
): Promise<{ rows: PayableRow[]; totals: Omit<PayableRow, "vendorName"> }> {
  const by = new Map<string, PayableRow>();
  const blank = (vendorName: string): PayableRow => ({
    vendorName,
    openCents: 0,
    current: 0,
    late30: 0,
    late60: 0,
    later: 0,
    creditsCents: 0,
    bills: 0,
  });
  for (const b of await listBills(scope, { open: true })) {
    const r = by.get(b.vendorName.toLowerCase()) ?? blank(b.vendorName);
    by.set(b.vendorName.toLowerCase(), r);
    r.bills += 1;
    if (b.kind === "credit") {
      r.creditsCents += b.openCents;
      r.openCents -= b.openCents;
      continue;
    }
    r.openCents += b.openCents;
    const late = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${b.dueDate}T00:00:00Z`)) / 86_400_000);
    if (late <= 0) r.current += b.openCents;
    else if (late <= 30) r.late30 += b.openCents;
    else if (late <= 60) r.late60 += b.openCents;
    else r.later += b.openCents;
  }
  const rows = [...by.values()].sort((a, b) => a.vendorName.localeCompare(b.vendorName));
  const totals = rows.reduce(
    (t, r) => ({
      openCents: t.openCents + r.openCents,
      current: t.current + r.current,
      late30: t.late30 + r.late30,
      late60: t.late60 + r.late60,
      later: t.later + r.later,
      creditsCents: t.creditsCents + r.creditsCents,
      bills: t.bills + r.bills,
    }),
    { openCents: 0, current: 0, late30: 0, late60: 0, later: 0, creditsCents: 0, bills: 0 },
  );
  return { rows, totals };
}

// ---------------------------------------------------------------- what an imported invoice gives
export interface InvoicePrefill {
  vendorId: string | null;
  vendorName: string;
  number: string;
  date: string;
  /** What the importer read: product lines and the charge lines it left out, in cents. The person still chooses accounts and VAT. */
  netCents: number;
  /** The bill that already came from this invoice, if any. */
  billId: string | null;
}
/** What booking an applied, imported invoice starts from. Reads only what the importer stored (never the file). */
export async function invoicePrefill(scope: CompanyScope, invoiceId: string): Promise<InvoicePrefill> {
  const r = (
    await scope
      .selectFrom("invoices")
      .select(["id", "vendor_id", "vendor_name", "invoice_number", "invoice_date", "lines", "charges", "applied_at"])
      .where("id", "=", invoiceId)
      .execute()
  )[0];
  if (!r || r.applied_at == null) throw new InputError("That invoice has not been imported.");
  const parse = (s: string | null): unknown[] => {
    try {
      const v = JSON.parse(s ?? "[]");
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  let cents = 0;
  for (const l of parse(r.lines) as { total?: number | null; qty?: number | null; unitPrice?: number }[]) {
    const v = l.total ?? (l.qty ?? 1) * (l.unitPrice ?? 0);
    if (Number.isFinite(v)) cents += Math.round(v * 100);
  }
  for (const c of parse(r.charges) as { cents?: number }[]) if (Number.isFinite(c.cents)) cents += Math.round(c.cents!);
  const bill = (
    await scope.selectFrom("ledger_bills").select("id").where("source", "=", "invoice").where("source_id", "=", invoiceId).execute()
  )[0];
  return {
    vendorId: r.vendor_id,
    vendorName: r.vendor_name,
    number: r.invoice_number,
    date: r.invoice_date,
    netCents: Math.max(0, cents),
    billId: bill?.id ?? null,
  };
}

// ---------------------------------------------------------------- supplier details
export interface SupplierDetails {
  vendorId: string;
  vatNumber: string | null;
  address: string | null;
  iban: string | null;
}
/** The check digits of an IBAN (ISO 13616, mod 97). */
export function ibanOk(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}
export const cleanIban = (x: unknown): string =>
  String(x ?? "")
    .replace(/\s+/g, "")
    .toUpperCase();
const ctx = (vendorId: string) => `ledger_supplier_details.iban:${vendorId}`;

export async function setSupplierDetails(
  scope: CompanyScope,
  sealer: Sealer,
  vendorId: string,
  input: { vatNumber?: unknown; address?: unknown; iban?: unknown },
  now = Date.now(),
): Promise<void> {
  if (!(await scope.selectFrom("vendors").select("id").where("id", "=", vendorId).execute())[0])
    throw new InputError("That supplier does not exist.");
  const vat = typeof input.vatNumber === "string" ? input.vatNumber.replace(/[\s.]+/g, "").toUpperCase() : "";
  if (vat && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(vat))
    throw new InputError("Write the VAT number with its country letters, like BE0123456789.", "vatNumber");
  const address = typeof input.address === "string" ? input.address.trim().slice(0, 300) : "";
  const iban = cleanIban(input.iban);
  if (iban && !ibanOk(iban)) throw new InputError("That bank account number is not right. Check it against the invoice.", "iban");
  const values = {
    vat_number: vat || null,
    address: address || null,
    iban_sealed: iban ? sealer.seal(iban, ctx(vendorId)) : null,
    updated_at: now,
  };
  const have = (await scope.selectFrom("ledger_supplier_details").select("vendor_id").where("vendor_id", "=", vendorId).execute())[0];
  if (have) await scope.updateTable("ledger_supplier_details").set(values).where("vendor_id", "=", vendorId).execute();
  else await scope.insertInto("ledger_supplier_details", { vendor_id: vendorId, ...values }).execute();
}

/** The business's suppliers for the books: every vendor not archived, and whether a bank account is on file for it. */
export async function listSuppliers(scope: CompanyScope): Promise<{ id: string; name: string; hasIban: boolean }[]> {
  const vendors = await scope.selectFrom("vendors").select(["id", "name"]).where("archived_at", "is", null).orderBy("name").execute();
  const have = new Set(
    (await scope.selectFrom("ledger_supplier_details").select(["vendor_id", "iban_sealed"]).execute())
      .filter((d) => d.iban_sealed)
      .map((d) => d.vendor_id),
  );
  return vendors.map((v) => ({ id: v.id, name: v.name, hasIban: have.has(v.id) }));
}

export async function getSupplierDetails(scope: CompanyScope, sealer: Sealer | null, vendorId: string): Promise<SupplierDetails> {
  const r = (await scope.selectFrom("ledger_supplier_details").selectAll().where("vendor_id", "=", vendorId).execute())[0];
  return {
    vendorId,
    vatNumber: r?.vat_number ?? null,
    address: r?.address ?? null,
    iban: r?.iban_sealed && sealer ? sealer.open(r.iban_sealed, ctx(vendorId)) : null,
  };
}

// ---------------------------------------------------------------- payment file
/** Text a SEPA file accepts: letters, digits and a few signs; anything else becomes a space. */
const sepaText = (s: string, max: number) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9/\-?:().,'+ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const euros = (cents: number) => (cents / 100).toFixed(2);

export interface SepaPayment {
  name: string;
  iban: string;
  cents: number;
  /** Shown to the supplier: the invoice number. */
  reference: string;
  id: string;
}
/**
 * A SEPA credit transfer file (pain.001.001.03) for a bank's upload page. It pays nothing by itself: the person sends it to
 * their bank and records each payment afterwards. A bank that wants a BIC is given "NOTPROVIDED", which SEPA allows.
 */
export function sepaFile(input: {
  debtorName: string;
  debtorIban: string;
  date: string;
  messageId: string;
  now?: number;
  payments: SepaPayment[];
}): string {
  if (input.payments.length === 0) throw new InputError("Choose at least one bill to pay.");
  const total = input.payments.reduce((n, p) => n + p.cents, 0);
  const created = new Date(input.now ?? Date.now()).toISOString().slice(0, 19);
  const n = input.payments.length;
  const tx = input.payments
    .map(
      (p) =>
        `<CdtTrfTxInf><PmtId><EndToEndId>${xml(sepaText(p.id, 35))}</EndToEndId></PmtId><Amt><InstdAmt Ccy="EUR">${euros(p.cents)}</InstdAmt></Amt><Cdtr><Nm>${xml(sepaText(p.name, 70))}</Nm></Cdtr><CdtrAcct><Id><IBAN>${p.iban}</IBAN></Id></CdtrAcct><RmtInf><Ustrd>${xml(sepaText(p.reference, 140))}</Ustrd></RmtInf></CdtTrfTxInf>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"><CstmrCdtTrfInitn><GrpHdr><MsgId>${xml(sepaText(input.messageId, 35))}</MsgId><CreDtTm>${created}</CreDtTm><NbOfTxs>${n}</NbOfTxs><CtrlSum>${euros(total)}</CtrlSum><InitgPty><Nm>${xml(sepaText(input.debtorName, 70))}</Nm></InitgPty></GrpHdr><PmtInf><PmtInfId>${xml(sepaText(input.messageId, 35))}-1</PmtInfId><PmtMtd>TRF</PmtMtd><NbOfTxs>${n}</NbOfTxs><CtrlSum>${euros(total)}</CtrlSum><PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf><ReqdExctnDt>${input.date}</ReqdExctnDt><Dbtr><Nm>${xml(sepaText(input.debtorName, 70))}</Nm></Dbtr><DbtrAcct><Id><IBAN>${input.debtorIban}</IBAN></Id></DbtrAcct><DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt><ChrgBr>SLEV</ChrgBr>${tx}</PmtInf></CstmrCdtTrfInitn></Document>
`;
}
