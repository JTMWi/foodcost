import { randomUUID } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { BANK_CODE } from "./bills.ts";
import { createDraft, postEntry } from "./books.ts";
import { addDays, isIsoDate } from "./dates.ts";
import { isVatCode, vatInside, vatOn, vatPercent, type VatCode } from "./vat.ts";

/*
 * Sales and customers (ADR 0035, phase 3). Two kinds of income reach the books. Daily takings are typed once a day (or taken from
 * the till's closed sales when the till is on): by VAT rate and by how it was paid. An invoice or credit note to a customer is
 * numbered without gaps per financial year, posted at once, and followed until it is received. Nothing here sends anything:
 * a customer gets the invoice by hand for now (Peppol is a later step).
 */
export const CUSTOMERS_CODE = "400";
export const OUTPUT_VAT_CODE = "451";
export const CASH_CODE = "570";
/** What card, voucher and other payments wait on until the bank or the issuer pays: a clearing account. */
export const CLEARING_CODE = "580";
/** The sales account of each VAT rate in the starting chart. */
export const SALES_CODE: Record<VatCode, string> = { A: "7000", B: "7001", C: "7002", D: "7003", X: "7003" };
export const PAYMENT_METHODS = ["cash", "card", "voucher", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
const DEFAULT_DAYS = 30;

const whole = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x > 0 && x <= 100_000_000_000;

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

// ---------------------------------------------------------------- customers
export interface Customer {
  id: string;
  name: string;
  vatNumber: string | null;
  address: string | null;
  email: string | null;
  paymentDays: number | null;
  archived: boolean;
}
export interface CustomerInput {
  name?: unknown;
  vatNumber?: unknown;
  address?: unknown;
  email?: unknown;
  paymentDays?: unknown;
}
function cleanCustomer(input: CustomerInput) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new InputError("Write the customer's name.", "name");
  if (name.length > 120) throw new InputError("Keep the name under 120 characters.", "name");
  const vat = typeof input.vatNumber === "string" ? input.vatNumber.replace(/[\s.]+/g, "").toUpperCase() : "";
  if (vat && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(vat))
    throw new InputError("Write the VAT number with its country letters, like BE0123456789.", "vatNumber");
  const address = typeof input.address === "string" ? input.address.trim().slice(0, 300) : "";
  const email = typeof input.email === "string" ? input.email.trim().slice(0, 120) : "";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError("That email address is not right.", "email");
  let days: number | null = null;
  if (input.paymentDays != null && input.paymentDays !== "") {
    if (typeof input.paymentDays !== "number" || !Number.isInteger(input.paymentDays) || input.paymentDays < 0 || input.paymentDays > 365) {
      throw new InputError("Days to pay is a whole number from 0 to 365.", "paymentDays");
    }
    days = input.paymentDays;
  }
  return { name, vat_number: vat || null, address: address || null, email: email || null, payment_days: days };
}
const customerRow = (r: {
  id: string;
  name: string;
  vat_number: string | null;
  address: string | null;
  email: string | null;
  payment_days: number | null;
  archived_at: number | null;
}): Customer => ({
  id: r.id,
  name: r.name,
  vatNumber: r.vat_number,
  address: r.address,
  email: r.email,
  paymentDays: r.payment_days == null ? null : Number(r.payment_days),
  archived: r.archived_at != null,
});

export async function addCustomer(scope: CompanyScope, input: CustomerInput, now = Date.now()): Promise<Customer> {
  const v = cleanCustomer(input);
  const id = randomUUID();
  await scope.insertInto("ledger_customers", { id, ...v, archived_at: null, created_at: now }).execute();
  return getCustomer(scope, id);
}
export async function updateCustomer(scope: CompanyScope, id: string, input: CustomerInput): Promise<Customer> {
  await getCustomer(scope, id);
  await scope.updateTable("ledger_customers").set(cleanCustomer(input)).where("id", "=", id).execute();
  return getCustomer(scope, id);
}
/** A customer with invoices is only hidden, never removed. */
export async function archiveCustomer(scope: CompanyScope, id: string, archived: boolean, now = Date.now()): Promise<void> {
  await getCustomer(scope, id);
  await scope
    .updateTable("ledger_customers")
    .set({ archived_at: archived ? now : null })
    .where("id", "=", id)
    .execute();
}
export async function getCustomer(scope: CompanyScope, id: string): Promise<Customer> {
  const r = (await scope.selectFrom("ledger_customers").selectAll().where("id", "=", id).execute())[0];
  if (!r) throw new InputError("That customer does not exist.");
  return customerRow(r);
}
export async function listCustomers(scope: CompanyScope): Promise<Customer[]> {
  return (await scope.selectFrom("ledger_customers").selectAll().orderBy("name").execute()).map(customerRow);
}

// ---------------------------------------------------------------- invoices to customers
export interface SaleLineInput {
  accountId?: unknown;
  netCents?: unknown;
  vatCode?: unknown;
  description?: unknown;
}
export interface SaleInput {
  customerId?: unknown;
  date?: unknown;
  dueDate?: unknown;
  /** "invoice" (the default) or "credit". */
  kind?: unknown;
  lines?: unknown;
  note?: unknown;
}
export interface Sale {
  id: string;
  customerId: string;
  customerName: string;
  /** "2027/0001". */
  number: string;
  date: string;
  dueDate: string;
  kind: "invoice" | "credit";
  netCents: number;
  vatCents: number;
  totalCents: number;
  receivedCents: number;
  openCents: number;
  note: string | null;
  entryId: string;
}
type SaleRow = {
  id: string;
  customer_id: string;
  customer_name: string;
  year_id: string;
  number: number;
  sale_date: string;
  due_date: string;
  kind: string;
  net_cents: number;
  vat_cents: number;
  total_cents: number;
  received_cents: number;
  note: string | null;
  entry_id: string;
};
const numberOf = (yearStart: string, n: number) => `${yearStart.slice(0, 4)}/${String(n).padStart(4, "0")}`;
async function saleRows(scope: CompanyScope, rows: SaleRow[]): Promise<Sale[]> {
  const years = new Map((await scope.selectFrom("ledger_years").select(["id", "start_date"]).execute()).map((y) => [y.id, y.start_date]));
  return rows.map((r) => ({
    id: r.id,
    customerId: r.customer_id,
    customerName: r.customer_name,
    number: numberOf(years.get(r.year_id) ?? "0000", Number(r.number)),
    date: r.sale_date,
    dueDate: r.due_date,
    kind: r.kind === "credit" ? "credit" : "invoice",
    netCents: Number(r.net_cents),
    vatCents: Number(r.vat_cents),
    totalCents: Number(r.total_cents),
    receivedCents: Number(r.received_cents),
    openCents: Number(r.total_cents) - Number(r.received_cents),
    note: r.note,
    entryId: r.entry_id,
  }));
}

/** Issues an invoice or credit note to a customer: numbered, posted, and kept for the receivables list. */
export async function issueSale(scope: CompanyScope, input: SaleInput, by: { userId: string }, now = Date.now()): Promise<Sale> {
  const customer = await getCustomer(scope, typeof input.customerId === "string" ? input.customerId : "");
  if (customer.archived) throw new InputError("That customer is archived.", "customerId");
  if (!isIsoDate(input.date)) throw new InputError("Choose the date of the invoice.", "date");
  const date = input.date;
  const kind = input.kind === "credit" ? "credit" : "invoice";
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new InputError("Add at least one line.", "lines");
  if (input.lines.length > 50) throw new InputError("An invoice has at most 50 lines.", "lines");
  if (input.dueDate != null && input.dueDate !== "" && !isIsoDate(input.dueDate)) throw new InputError("Choose a due date.", "dueDate");
  const dueDate = typeof input.dueDate === "string" && input.dueDate ? input.dueDate : addDays(date, customer.paymentDays ?? DEFAULT_DAYS);
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) : "";

  const year = (
    await scope.selectFrom("ledger_years").selectAll().where("start_date", "<=", date).where("end_date", ">=", date).execute()
  )[0];
  if (!year) throw new InputError(`No financial year covers ${date}. Add the year first.`, "date");
  if (year.closed_at != null) throw new InputError("That financial year is closed.", "date");

  let net = 0;
  let vat = 0;
  const lines = (input.lines as SaleLineInput[]).map((raw, i) => {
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
  const total = net + vat;

  await scope.lock(`sales:${year.id}`);
  const last = (
    await scope.selectFrom("ledger_sales").select("number").where("year_id", "=", year.id).orderBy("number", "desc").limit(1).execute()
  )[0];
  const number = (last ? Number(last.number) : 0) + 1;
  const ref = numberOf(year.start_date, number);

  const credit = kind === "credit";
  const customers = await accountByCode(scope, CUSTOMERS_CODE);
  const outputVat = vat > 0 ? await accountByCode(scope, OUTPUT_VAT_CODE) : null;
  const id = randomUUID();
  const draft = await createDraft(
    scope,
    {
      journalId: await journalOfKind(scope, "sale"),
      date,
      description: `${credit ? "Credit note" : "Invoice"} ${ref} ${customer.name}`,
      lines: [
        { accountId: customers, debitCents: credit ? 0 : total, creditCents: credit ? total : 0 },
        ...lines.map((l) => ({
          accountId: l.accountId,
          debitCents: credit ? l.cents : 0,
          creditCents: credit ? 0 : l.cents,
          vatCode: l.vatCode,
          description: l.description,
        })),
        ...(outputVat ? [{ accountId: outputVat, debitCents: credit ? vat : 0, creditCents: credit ? 0 : vat }] : []),
      ],
    },
    by,
    now,
    { source: "sale", sourceId: id },
  );
  const posted = await postEntry(scope, draft.id, by, now);
  await scope
    .insertInto("ledger_sales", {
      id,
      customer_id: customer.id,
      customer_name: customer.name,
      year_id: year.id,
      number,
      sale_date: date,
      due_date: dueDate,
      kind,
      net_cents: net,
      vat_cents: vat,
      total_cents: total,
      received_cents: 0,
      note: note || null,
      entry_id: posted.id,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  return getSale(scope, id);
}

export async function getSale(scope: CompanyScope, id: string): Promise<Sale> {
  const r = (await scope.selectFrom("ledger_sales").selectAll().where("id", "=", id).execute())[0];
  if (!r) throw new InputError("That invoice does not exist.");
  return (await saleRows(scope, [r]))[0]!;
}
/** Invoices and credit notes, the newest first. */
export async function listSales(scope: CompanyScope, f: { open?: boolean; customerId?: string } = {}): Promise<Sale[]> {
  let q = scope.selectFrom("ledger_sales").selectAll();
  if (f.customerId) q = q.where("customer_id", "=", f.customerId);
  const rows = await q.orderBy("sale_date", "desc").orderBy("number", "desc").limit(1000).execute();
  const sales = await saleRows(scope, rows);
  return f.open ? sales.filter((s) => s.openCents > 0) : sales;
}

/** Records money received on an invoice (or paid back on a credit note) in the bank journal. */
export async function receiveSale(
  scope: CompanyScope,
  saleId: string,
  input: { date?: unknown; amountCents?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<Sale> {
  return (await receiveSaleEntry(scope, saleId, input, by, now)).sale;
}
/** The same, and says which entry holds the money (a bank line booked against an invoice keeps it). */
export async function receiveSaleEntry(
  scope: CompanyScope,
  saleId: string,
  input: { date?: unknown; amountCents?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<{ sale: Sale; entryId: string }> {
  const sale = await getSale(scope, saleId);
  if (sale.openCents <= 0) throw new InputError("That invoice is settled already.");
  if (!isIsoDate(input.date)) throw new InputError("Choose the day the money came in.", "date");
  const amount = input.amountCents == null ? sale.openCents : input.amountCents;
  if (!whole(amount) || amount > sale.openCents) {
    throw new InputError(`Enter a whole amount above 0 and at most ${(sale.openCents / 100).toFixed(2)}.`, "amountCents");
  }
  const customers = await accountByCode(scope, CUSTOMERS_CODE);
  const bank = await accountByCode(scope, BANK_CODE);
  const credit = sale.kind === "credit";
  const draft = await createDraft(
    scope,
    {
      journalId: await journalOfKind(scope, "bank"),
      date: input.date,
      description: `${credit ? "Refund to" : "Payment from"} ${sale.customerName}, ${sale.number}`,
      lines: [
        { accountId: bank, debitCents: credit ? 0 : amount, creditCents: credit ? amount : 0 },
        { accountId: customers, debitCents: credit ? amount : 0, creditCents: credit ? 0 : amount },
      ],
    },
    by,
    now,
    { source: "sale-receipt", sourceId: saleId },
  );
  const posted = await postEntry(scope, draft.id, by, now);
  await scope
    .insertInto("ledger_sale_receipts", {
      id: randomUUID(),
      sale_id: saleId,
      entry_id: posted.id,
      date: input.date,
      amount_cents: amount,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  await scope
    .updateTable("ledger_sales")
    .set({ received_cents: sale.receivedCents + amount })
    .where("id", "=", saleId)
    .execute();
  return { sale: await getSale(scope, saleId), entryId: posted.id };
}

export interface ReceivableRow {
  customerName: string;
  openCents: number;
  current: number;
  late30: number;
  late60: number;
  later: number;
  creditsCents: number;
  invoices: number;
}
/** What customers owe on a day, by how late it is: `current` (not yet due), `late30` (1 to 30 days), `late60` (31 to 60), `later`. */
export async function receivables(
  scope: CompanyScope,
  today: string,
): Promise<{ rows: ReceivableRow[]; totals: Omit<ReceivableRow, "customerName"> }> {
  const by = new Map<string, ReceivableRow>();
  const blank = (customerName: string): ReceivableRow => ({
    customerName,
    openCents: 0,
    current: 0,
    late30: 0,
    late60: 0,
    later: 0,
    creditsCents: 0,
    invoices: 0,
  });
  for (const s of await listSales(scope, { open: true })) {
    const r = by.get(s.customerId) ?? blank(s.customerName);
    by.set(s.customerId, r);
    r.invoices += 1;
    if (s.kind === "credit") {
      r.creditsCents += s.openCents;
      r.openCents -= s.openCents;
      continue;
    }
    r.openCents += s.openCents;
    const late = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${s.dueDate}T00:00:00Z`)) / 86_400_000);
    if (late <= 0) r.current += s.openCents;
    else if (late <= 30) r.late30 += s.openCents;
    else if (late <= 60) r.late60 += s.openCents;
    else r.later += s.openCents;
  }
  const rows = [...by.values()].sort((a, b) => a.customerName.localeCompare(b.customerName));
  const totals = rows.reduce(
    (t, r) => ({
      openCents: t.openCents + r.openCents,
      current: t.current + r.current,
      late30: t.late30 + r.late30,
      late60: t.late60 + r.late60,
      later: t.later + r.later,
      creditsCents: t.creditsCents + r.creditsCents,
      invoices: t.invoices + r.invoices,
    }),
    { openCents: 0, current: 0, late30: 0, late60: 0, later: 0, creditsCents: 0, invoices: 0 },
  );
  return { rows, totals };
}

// ---------------------------------------------------------------- daily takings
export interface Takings {
  date: string;
  /** What was sold per VAT code, VAT included. */
  sales: { vatCode: VatCode; grossCents: number }[];
  /** How it was paid. */
  payments: { method: PaymentMethod; cents: number }[];
}
export interface TakingsBooked extends Takings {
  entryId: string;
  ref: string;
  totalCents: number;
  reversed: boolean;
}

/** Day figures for the books from what the till closed on that business day, refunds taken off. Reads events only; changes nothing. */
export async function takingsFromTill(scope: CompanyScope, date: string): Promise<Takings & { tickets: number }> {
  if (!isIsoDate(date)) throw new InputError("Choose the day.", "date");
  const events = await scope
    .selectFrom("events")
    .select("payload")
    .where("type", "=", "till.sale")
    .where("business_date", "=", date)
    .where("training", "=", 0)
    .execute();
  const sales = new Map<VatCode, number>();
  const payments = new Map<PaymentMethod, number>();
  for (const e of events) {
    let p: { kind?: string; lines?: { totalCents?: number; vatCode?: string }[]; payments?: { method?: string; amountCents?: number }[] };
    try {
      p = JSON.parse(e.payload);
    } catch {
      continue;
    }
    const sign = p.kind === "refund" ? -1 : 1;
    for (const l of p.lines ?? []) {
      if (!isVatCode(l.vatCode) || typeof l.totalCents !== "number") continue;
      sales.set(l.vatCode, (sales.get(l.vatCode) ?? 0) + sign * l.totalCents);
    }
    for (const pay of p.payments ?? []) {
      const m = (PAYMENT_METHODS as readonly string[]).includes(pay.method ?? "") ? (pay.method as PaymentMethod) : "other";
      if (typeof pay.amountCents === "number") payments.set(m, (payments.get(m) ?? 0) + sign * pay.amountCents);
    }
  }
  return {
    date,
    tickets: events.length,
    sales: [...sales].filter(([, c]) => c !== 0).map(([vatCode, grossCents]) => ({ vatCode, grossCents })),
    payments: [...payments].filter(([, c]) => c !== 0).map(([method, cents]) => ({ method, cents })),
  };
}

/**
 * Books a day's takings in the sales journal: what was sold per VAT code (the VAT inside it taken out), against how it was paid.
 * The two must add up to the same amount. A day is booked once; to book it again, take the entry back first.
 */
export async function bookTakings(
  scope: CompanyScope,
  input: { date?: unknown; sales?: unknown; payments?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<TakingsBooked> {
  if (!isIsoDate(input.date)) throw new InputError("Choose the day of the takings.", "date");
  const date = input.date;
  const today = new Date(now).toISOString().slice(0, 10);
  if (date > today) throw new InputError("Takings can't be booked before the day is over.", "date");
  const salesIn = Array.isArray(input.sales) ? (input.sales as { vatCode?: unknown; grossCents?: unknown }[]) : [];
  const paysIn = Array.isArray(input.payments) ? (input.payments as { method?: unknown; cents?: unknown }[]) : [];
  if (salesIn.length === 0) throw new InputError("Add what was sold.", "sales");
  const gross = new Map<VatCode, number>();
  for (const s of salesIn) {
    if (!isVatCode(s?.vatCode)) throw new InputError("Choose a VAT code for each amount sold.", "sales");
    if (!whole(s.grossCents)) throw new InputError("Amounts sold are whole cents above 0.", "sales");
    gross.set(s.vatCode, (gross.get(s.vatCode) ?? 0) + s.grossCents);
  }
  const paid = new Map<PaymentMethod, number>();
  for (const p of paysIn) {
    if (!(PAYMENT_METHODS as readonly string[]).includes(String(p?.method)))
      throw new InputError("Choose how each amount was paid.", "payments");
    if (!whole(p.cents)) throw new InputError("Amounts paid are whole cents above 0.", "payments");
    paid.set(p.method as PaymentMethod, (paid.get(p.method as PaymentMethod) ?? 0) + p.cents);
  }
  const soldTotal = [...gross.values()].reduce((n, c) => n + c, 0);
  const paidTotal = [...paid.values()].reduce((n, c) => n + c, 0);
  if (soldTotal !== paidTotal) {
    const diff = ((paidTotal - soldTotal) / 100).toFixed(2);
    throw new InputError(
      `What was paid is ${diff.startsWith("-") ? diff.slice(1) + " less" : diff + " more"} than what was sold. Both must add up to the same amount.`,
      "payments",
    );
  }

  // One booking per day: an earlier one counts unless it was taken back.
  const earlier = await scope
    .selectFrom("ledger_entries")
    .select("id")
    .where("source", "=", "takings")
    .where("source_id", "=", date)
    .execute();
  for (const e of earlier) {
    const back = (await scope.selectFrom("ledger_entries").select("id").where("reverses_id", "=", e.id).execute())[0];
    if (!back)
      throw new InputError(`The takings of ${date} are booked already. Take that entry back under Entries to book them again.`, "date");
  }

  const lines: { accountId: string; debitCents?: number; creditCents?: number; vatCode?: string }[] = [];
  const accountFor = (m: PaymentMethod) => (m === "cash" ? CASH_CODE : CLEARING_CODE);
  const debitByAccount = new Map<string, number>();
  for (const [m, c] of paid) debitByAccount.set(accountFor(m), (debitByAccount.get(accountFor(m)) ?? 0) + c);
  for (const [code, c] of debitByAccount) lines.push({ accountId: await accountByCode(scope, code), debitCents: c });
  const creditByAccount = new Map<string, { net: number; code: VatCode }>();
  let vatTotal = 0;
  for (const [code, g] of gross) {
    const pct = vatPercent(code, date);
    if (pct == null) throw new InputError(`VAT code ${code} did not exist on ${date}.`, "sales");
    const vat = vatInside(g, pct);
    vatTotal += vat;
    const acc = SALES_CODE[code];
    const have = creditByAccount.get(acc);
    creditByAccount.set(acc, { net: (have?.net ?? 0) + g - vat, code: have?.code ?? code });
  }
  for (const [code, v] of creditByAccount) lines.push({ accountId: await accountByCode(scope, code), creditCents: v.net, vatCode: v.code });
  if (vatTotal > 0) lines.push({ accountId: await accountByCode(scope, OUTPUT_VAT_CODE), creditCents: vatTotal });

  const draft = await createDraft(
    scope,
    { journalId: await journalOfKind(scope, "sale"), date, description: `Takings ${date}`, lines },
    by,
    now,
    { source: "takings", sourceId: date },
  );
  const posted = await postEntry(scope, draft.id, by, now);
  return {
    date,
    sales: [...gross].map(([vatCode, grossCents]) => ({ vatCode, grossCents })),
    payments: [...paid].map(([method, cents]) => ({ method, cents })),
    entryId: posted.id,
    ref: posted.ref,
    totalCents: soldTotal,
    reversed: false,
  };
}

/** The days booked as takings in a period, newest first, with whether each was taken back. */
export async function listTakings(
  scope: CompanyScope,
  f: { from?: string; to?: string } = {},
): Promise<{ date: string; entryId: string; ref: string; totalCents: number; reversed: boolean }[]> {
  let q = scope.selectFrom("ledger_entries").select(["id", "source_id", "number", "journal_id", "year_id"]).where("source", "=", "takings");
  if (f.from) q = q.where("date", ">=", f.from);
  if (f.to) q = q.where("date", "<=", f.to);
  const rows = await q.orderBy("date", "desc").limit(400).execute();
  const out = [];
  for (const r of rows) {
    const back = (await scope.selectFrom("ledger_entries").select("id").where("reverses_id", "=", r.id).execute())[0];
    const lines = await scope.selectFrom("ledger_lines").select("debit_cents").where("entry_id", "=", r.id).execute();
    const entry = (await scope.selectFrom("ledger_entries").select(["number"]).where("id", "=", r.id).execute())[0]!;
    const journal = (await scope.selectFrom("ledger_journals").select("code").where("id", "=", r.journal_id).execute())[0]!;
    const year = (await scope.selectFrom("ledger_years").select("start_date").where("id", "=", r.year_id).execute())[0]!;
    out.push({
      date: r.source_id ?? "",
      entryId: r.id,
      ref:
        entry.number == null
          ? `${journal.code} draft`
          : `${journal.code}/${year.start_date.slice(0, 4)}/${String(entry.number).padStart(4, "0")}`,
      totalCents: lines.reduce((n, l) => n + Number(l.debit_cents), 0),
      reversed: !!back,
    });
  }
  return out;
}
