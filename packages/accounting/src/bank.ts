import { createHash, randomUUID } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { readStatement, type Statement, type StatementLine } from "./bank-read.ts";
import { BANK_CODE, listBills, payBillEntry, type Bill } from "./bills.ts";
import { createDraft, postEntry } from "./books.ts";
import { isIsoDate } from "./dates.ts";
import { CASH_CODE, CLEARING_CODE, listSales, receiveSaleEntry, type Sale } from "./sales.ts";

/*
 * Bank and cash (ADR 0035, phase 4). A statement file (CODA, CAMT.053 or CSV; John's A6: no live bank connection) is read into
 * bank lines that wait until someone books them: against a bill or an invoice (which then counts as paid), or against an account
 * (bank charges, a cash deposit, a card payout on the clearing account). Foodcost suggests, a person decides, and a booked
 * line is final: a mistake is corrected by reversing its entry, like any other entry. The cash book is the cash account with a
 * running balance, plain moves (deposit, expense) and a count that books the difference.
 */
const whole = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x > 0 && x <= 100_000_000_000;
const MAX_NOTE = 300;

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

// ---------------------------------------------------------------- import

export interface BankLine {
  id: string;
  iban: string | null;
  date: string;
  amountCents: number;
  counterparty: string | null;
  counterpartyIban: string | null;
  message: string | null;
  status: "open" | "booked" | "ignored";
  entryId: string | null;
  bookedAs: string | null;
  fileName: string | null;
}
const lineOf = (r: {
  id: string;
  iban: string | null;
  line_date: string;
  amount_cents: number;
  counterparty: string | null;
  counterparty_iban: string | null;
  message: string | null;
  status: string;
  entry_id: string | null;
  booked_as: string | null;
  file_name: string | null;
}): BankLine => ({
  id: r.id,
  iban: r.iban,
  date: r.line_date,
  amountCents: Number(r.amount_cents),
  counterparty: r.counterparty,
  counterpartyIban: r.counterparty_iban,
  message: r.message,
  status: r.status as BankLine["status"],
  entryId: r.entry_id,
  bookedAs: r.booked_as,
  fileName: r.file_name,
});

export interface ImportResult {
  format: Statement["format"];
  /** New lines kept. */
  added: number;
  /** Lines the books already had (an overlapping file read twice). */
  alreadyHad: number;
  skipped: Statement["skipped"];
  firstDate: string | null;
  lastDate: string | null;
}

/** A line's fingerprint: the same line in an overlapping file gives the same one; two identical lines in one file get a number each. */
const fingerprint = (l: StatementLine, nth: number): string =>
  createHash("sha256")
    .update([l.iban ?? "", l.date, l.amountCents, l.counterpartyIban ?? "", l.counterparty ?? "", l.message ?? "", nth].join("\u0001"))
    .digest("hex");

/** Reads a statement file and keeps the lines it did not have yet. Nothing is booked. */
export async function importStatement(
  scope: CompanyScope,
  file: { name?: string | null; bytes: Uint8Array },
  by: { userId: string },
  now = Date.now(),
): Promise<ImportResult> {
  let st: Statement;
  try {
    st = readStatement(file.bytes);
  } catch (e) {
    throw new InputError(e instanceof Error ? e.message : "That file could not be read.");
  }
  const seen = new Map<string, number>();
  const prints = st.lines.map((l) => {
    const base = fingerprint(l, 0);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return fingerprint(l, n);
  });
  const have = new Set<string>();
  for (let i = 0; i < prints.length; i += 500) {
    const part = prints.slice(i, i + 500);
    for (const r of await scope.selectFrom("ledger_bank_lines").select("fingerprint").where("fingerprint", "in", part).execute()) {
      have.add(r.fingerprint);
    }
  }
  const name = (file.name ?? "").replace(/[\\/]/g, "_").slice(0, 120) || null;
  let added = 0;
  for (const [i, l] of st.lines.entries()) {
    if (have.has(prints[i]!)) continue;
    await scope
      .insertInto("ledger_bank_lines", {
        id: randomUUID(),
        fingerprint: prints[i]!,
        iban: l.iban,
        line_date: l.date,
        amount_cents: l.amountCents,
        counterparty: l.counterparty,
        counterparty_iban: l.counterpartyIban,
        message: l.message,
        status: "open",
        entry_id: null,
        booked_as: null,
        file_name: name,
        imported_by: by.userId,
        imported_at: now,
      })
      .execute();
    added += 1;
  }
  const dates = st.lines.map((l) => l.date).sort();
  return {
    format: st.format,
    added,
    alreadyHad: st.lines.length - added,
    skipped: st.skipped.slice(0, 50),
    firstDate: dates[0] ?? null,
    lastDate: dates[dates.length - 1] ?? null,
  };
}

// ---------------------------------------------------------------- suggestions

export interface Suggestion {
  kind: "bill" | "sale" | "account";
  /** Bill or sale id. */
  id?: string;
  /** Account number, for kind account. */
  code?: string;
  /** What to show: "Bill 2027-114 from Metro" or "Account 656 Bank and card charges". */
  label: string;
  reason: string;
}

const norm = (x: string | null | undefined): string => (x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Words in a bank line that point at an account: card payouts wait on the clearing account, charges are charges. */
const ACCOUNT_HINTS: { test: RegExp; incoming: boolean | null; code: string; reason: string }[] = [
  {
    test: /\b(visa|mastercard|maestro|bancontact|payconiq|worldline|adyen|ingenico|sumup|viva|mollie|stripe|payout|settlement)\b/i,
    incoming: true,
    code: CLEARING_CODE,
    reason: "Looks like a card or app payout",
  },
  {
    test: /\b(kosten|frais|charges|fees|onkosten|rekeninghouder|tarief|bijdrage)\b/i,
    incoming: false,
    code: "656",
    reason: "Looks like a bank charge",
  },
  { test: /\b(rente|interest|intérêts|interets)\b/i, incoming: false, code: "650", reason: "Looks like interest paid" },
  { test: /\b(rente|interest|intérêts|interets)\b/i, incoming: true, code: "751", reason: "Looks like interest received" },
];

function suggest(
  line: { amountCents: number; counterparty: string | null; message: string | null },
  bills: Bill[],
  sales: Sale[],
): Suggestion[] {
  const out: (Suggestion & { score: number })[] = [];
  const abs = Math.abs(line.amountCents);
  const hay = norm(`${line.message ?? ""} ${line.counterparty ?? ""}`);
  const who = norm(line.counterparty);
  const score = (number: string, party: string, open: number): { score: number; reason: string } | null => {
    if (abs > open) return null;
    let s = 0;
    const why: string[] = [];
    const num = norm(number);
    if (num.length >= 3 && hay.includes(num)) {
      s += 3;
      why.push("the number is in the message");
    }
    const p = norm(party);
    if (p.length >= 4 && who && (who.includes(p) || p.includes(who))) {
      s += 2;
      why.push("the name matches");
    }
    if (abs === open) {
      s += 2;
      why.push("the amount matches");
    }
    return s >= 3 ? { score: s, reason: `${why.join(", ")}`.replace(/^./, (c) => c.toUpperCase()) } : null;
  };
  for (const b of bills) {
    // Money out pays an invoice from a supplier; money in is a refund on a credit note.
    if ((b.kind === "invoice") !== line.amountCents < 0) continue;
    const m = score(b.number, b.vendorName, b.openCents);
    if (m)
      out.push({
        kind: "bill",
        id: b.id,
        label: `${b.kind === "credit" ? "Credit note" : "Bill"} ${b.number} from ${b.vendorName}`,
        reason: m.reason,
        score: m.score,
      });
  }
  for (const s of sales) {
    // Money in settles an invoice to a customer; money out is a refund on a credit note.
    if ((s.kind === "invoice") !== line.amountCents > 0) continue;
    const m = score(s.number, s.customerName, s.openCents);
    if (m)
      out.push({
        kind: "sale",
        id: s.id,
        label: `${s.kind === "credit" ? "Credit note" : "Invoice"} ${s.number} to ${s.customerName}`,
        reason: m.reason,
        score: m.score,
      });
  }
  out.sort((a, b) => b.score - a.score);
  const picked: Suggestion[] = out.slice(0, 3).map(({ score: _s, ...rest }) => rest);
  if (!picked.length) {
    const text = `${line.message ?? ""} ${line.counterparty ?? ""}`;
    const hint = ACCOUNT_HINTS.find((h) => h.test.test(text) && (h.incoming == null || h.incoming === line.amountCents > 0));
    if (hint) picked.push({ kind: "account", code: hint.code, label: `Account ${hint.code}`, reason: hint.reason });
  }
  return picked;
}

export interface BankLineWithSuggestions extends BankLine {
  suggestions: Suggestion[];
}

export async function listBankLines(
  scope: CompanyScope,
  f: { status?: string; limit?: number } = {},
): Promise<{ lines: BankLineWithSuggestions[]; more: boolean }> {
  const status = f.status === "booked" || f.status === "ignored" ? f.status : "open";
  const limit = Math.min(Math.max(f.limit ?? 200, 1), 500);
  const rows = await scope
    .selectFrom("ledger_bank_lines")
    .selectAll()
    .where("status", "=", status)
    .orderBy("line_date", status === "open" ? "asc" : "desc")
    .orderBy("id")
    .limit(limit + 1)
    .execute();
  const lines = rows.slice(0, limit).map(lineOf);
  let bills: Bill[] = [];
  let sales: Sale[] = [];
  if (status === "open" && lines.length) {
    bills = await listBills(scope, { open: true });
    sales = await listSales(scope, { open: true });
  }
  return {
    lines: lines.map((l) => ({ ...l, suggestions: status === "open" ? suggest(l, bills, sales) : [] })),
    more: rows.length > limit,
  };
}

// ---------------------------------------------------------------- booking

export type BookTarget = { kind?: unknown; id?: unknown; code?: unknown; note?: unknown };

/** Books one open line: against a bill, an invoice, or an account. The bank entry is the line's; the bill or invoice counts as paid. */
export async function bookBankLine(
  scope: CompanyScope,
  lineId: string,
  target: BookTarget,
  by: { userId: string },
  now = Date.now(),
): Promise<BankLine> {
  const row = (await scope.selectFrom("ledger_bank_lines").selectAll().where("id", "=", lineId).execute())[0];
  if (!row) throw new InputError("That bank line is not here any more.");
  if (row.status !== "open") throw new InputError(row.status === "booked" ? "That line is booked already." : "Put that line back first.");
  const line = lineOf(row);
  const abs = Math.abs(line.amountCents);
  let entryId: string;
  let label: string;
  if (target.kind === "bill") {
    if (typeof target.id !== "string") throw new InputError("Choose the bill.", "id");
    const bill = (await listBills(scope, {})).find((b) => b.id === target.id);
    if (!bill) throw new InputError("That bill is not here any more.", "id");
    if ((bill.kind === "invoice") !== line.amountCents < 0) {
      throw new InputError(
        bill.kind === "invoice" ? "A bill is paid with money going out." : "A credit note is settled with money coming in.",
        "id",
      );
    }
    const done = await payBillEntry(scope, bill.id, { date: line.date, amountCents: abs }, by, now);
    entryId = done.entryId;
    label = `bill ${bill.number}`;
  } else if (target.kind === "sale") {
    if (typeof target.id !== "string") throw new InputError("Choose the invoice.", "id");
    const sale = (await listSales(scope, {})).find((s) => s.id === target.id);
    if (!sale) throw new InputError("That invoice is not here any more.", "id");
    if ((sale.kind === "invoice") !== line.amountCents > 0) {
      throw new InputError(
        sale.kind === "invoice" ? "An invoice is settled with money coming in." : "A credit note is paid back with money going out.",
        "id",
      );
    }
    const done = await receiveSaleEntry(scope, sale.id, { date: line.date, amountCents: abs }, by, now);
    entryId = done.entryId;
    label = `invoice ${sale.number}`;
  } else if (target.kind === "account") {
    const code = typeof target.code === "string" ? target.code.trim() : "";
    if (!/^[1-7]\d{2,7}$/.test(code)) throw new InputError("Choose the account to book it on.", "code");
    if (code === BANK_CODE) throw new InputError("Choose the other account: the bank side is the line itself.", "code");
    const other = await accountByCode(scope, code);
    const bank = await accountByCode(scope, BANK_CODE);
    const into = line.amountCents > 0;
    const words = [line.counterparty, line.message].filter(Boolean).join(", ").slice(0, 160) || "Bank line";
    const draft = await createDraft(
      scope,
      {
        journalId: await journalOfKind(scope, "bank"),
        date: line.date,
        description: words,
        lines: [
          { accountId: into ? bank : other, debitCents: abs, creditCents: 0 },
          { accountId: into ? other : bank, debitCents: 0, creditCents: abs },
        ],
      },
      by,
      now,
      { source: "bank-line", sourceId: lineId },
    );
    entryId = (await postEntry(scope, draft.id, by, now)).id;
    label = `account ${code}`;
  } else {
    throw new InputError("Choose what the line is: a bill, an invoice or an account.", "kind");
  }
  await scope
    .updateTable("ledger_bank_lines")
    .set({ status: "booked", entry_id: entryId, booked_as: label })
    .where("id", "=", lineId)
    .execute();
  return lineOf({ ...row, status: "booked", entry_id: entryId, booked_as: label });
}

/** Sets an open line aside (it is not ours, or it is booked some other way) or puts it back. */
export async function ignoreBankLine(scope: CompanyScope, lineId: string, ignored: boolean): Promise<void> {
  const row = (await scope.selectFrom("ledger_bank_lines").select(["status"]).where("id", "=", lineId).execute())[0];
  if (!row) throw new InputError("That bank line is not here any more.");
  if (row.status === "booked") throw new InputError("A booked line stays as it is. Reverse its entry to take it back.");
  await scope
    .updateTable("ledger_bank_lines")
    .set({ status: ignored ? "ignored" : "open" })
    .where("id", "=", lineId)
    .execute();
}

// ---------------------------------------------------------------- the account's balance and the bank's

async function balanceOf(scope: CompanyScope, code: string, upTo?: string): Promise<number> {
  const accountId = await accountByCode(scope, code);
  let q = scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .select(["ledger_lines.debit_cents as d", "ledger_lines.credit_cents as c"])
    .where("ledger_lines.account_id", "=", accountId)
    .where("ledger_entries.status", "=", "posted");
  if (upTo) q = q.where("ledger_entries.date", "<=", upTo);
  return (await q.execute()).reduce((s, r) => s + Number(r.d) - Number(r.c), 0);
}

export interface BankStatus {
  open: number;
  openCents: number;
  ignored: number;
  booked: number;
  /** The bank account in the books, debits less credits. */
  bookBalanceCents: number;
}
export async function bankStatus(scope: CompanyScope): Promise<BankStatus> {
  const rows = await scope.selectFrom("ledger_bank_lines").select(["status", "amount_cents"]).execute();
  const of = (s: string) => rows.filter((r) => r.status === s);
  return {
    open: of("open").length,
    openCents: of("open").reduce((n, r) => n + Number(r.amount_cents), 0),
    ignored: of("ignored").length,
    booked: of("booked").length,
    bookBalanceCents: await balanceOf(scope, BANK_CODE),
  };
}

// ---------------------------------------------------------------- cash

export interface CashRow {
  entryId: string;
  date: string;
  description: string;
  inCents: number;
  outCents: number;
  balanceCents: number;
}
export interface CashBook {
  from: string;
  to: string;
  openingCents: number;
  rows: CashRow[];
  closingCents: number;
}

/** The cash account over a period: opening balance, every posted move with a running balance, closing balance. */
export async function cashBook(scope: CompanyScope, input: { from?: unknown; to?: unknown }): Promise<CashBook> {
  if (!isIsoDate(input.from) || !isIsoDate(input.to)) throw new InputError("Choose the first and the last day.", "from");
  if (input.to < input.from) throw new InputError("The last day comes before the first.", "to");
  const cash = await accountByCode(scope, CASH_CODE);
  const before = new Date(`${input.from}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  const opening = await balanceOf(scope, CASH_CODE, before.toISOString().slice(0, 10));
  const lines = await scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .select([
      "ledger_entries.id as entry_id",
      "ledger_entries.date as date",
      "ledger_entries.description as description",
      "ledger_lines.debit_cents as d",
      "ledger_lines.credit_cents as c",
    ])
    .where("ledger_lines.account_id", "=", cash)
    .where("ledger_entries.status", "=", "posted")
    .where("ledger_entries.date", ">=", input.from)
    .where("ledger_entries.date", "<=", input.to)
    .orderBy("ledger_entries.date")
    .orderBy("ledger_entries.created_at")
    .orderBy("ledger_lines.position")
    .execute();
  let bal = opening;
  const rows = lines.map((r) => {
    bal += Number(r.d) - Number(r.c);
    return {
      entryId: r.entry_id,
      date: r.date,
      description: r.description,
      inCents: Number(r.d),
      outCents: Number(r.c),
      balanceCents: bal,
    };
  });
  return { from: input.from, to: input.to, openingCents: opening, rows, closingCents: bal };
}

export interface CashMoveInput {
  date?: unknown;
  amountCents?: unknown;
  /** in = money into the cash, out = money out of it. */
  direction?: unknown;
  /** "bank" (a deposit or a withdrawal) or an account number (an expense paid in cash, money received in cash). */
  counter?: unknown;
  description?: unknown;
}

/** A plain cash move: a deposit to the bank, a withdrawal, a small expense paid from the till, cash received for something else. */
export async function cashMove(
  scope: CompanyScope,
  input: CashMoveInput,
  by: { userId: string },
  now = Date.now(),
): Promise<{ entryId: string }> {
  if (!isIsoDate(input.date)) throw new InputError("Choose the day.", "date");
  if (!whole(input.amountCents)) throw new InputError("Enter a whole amount above 0, in cents.", "amountCents");
  if (input.direction !== "in" && input.direction !== "out") throw new InputError("Say whether the money goes in or out.", "direction");
  const counterCode = input.counter === "bank" ? BANK_CODE : typeof input.counter === "string" ? input.counter.trim() : "";
  if (!/^[1-7]\d{2,7}$/.test(counterCode) || counterCode === CASH_CODE)
    throw new InputError("Choose the bank or an account for the other side.", "counter");
  const description = typeof input.description === "string" ? input.description.trim().slice(0, MAX_NOTE) : "";
  if (!description) throw new InputError("Say what it is for.", "description");
  const cash = await accountByCode(scope, CASH_CODE);
  const other = await accountByCode(scope, counterCode);
  const into = input.direction === "in";
  const draft = await createDraft(
    scope,
    {
      journalId: await journalOfKind(scope, "cash"),
      date: input.date,
      description,
      lines: [
        { accountId: into ? cash : other, debitCents: input.amountCents, creditCents: 0 },
        { accountId: into ? other : cash, debitCents: 0, creditCents: input.amountCents },
      ],
    },
    by,
    now,
    { source: "cash-move" },
  );
  return { entryId: (await postEntry(scope, draft.id, by, now)).id };
}

export interface CashCount {
  id: string;
  date: string;
  countedCents: number;
  expectedCents: number;
  differenceCents: number;
  entryId: string | null;
  note: string | null;
}
/** Where a cash difference goes unless the person says otherwise: a shortage is a cost, a surplus is other income. */
export const CASH_SHORT_CODE = "613";
export const CASH_OVER_CODE = "740";

/** What was counted in the cash on a day. The books' balance up to that day is what was expected; a difference is booked as its own entry. */
export async function countCash(
  scope: CompanyScope,
  input: { date?: unknown; countedCents?: unknown; note?: unknown; accountCode?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<CashCount> {
  if (!isIsoDate(input.date)) throw new InputError("Choose the day of the count.", "date");
  const counted = input.countedCents;
  if (typeof counted !== "number" || !Number.isInteger(counted) || counted < 0 || counted > 100_000_000_000) {
    throw new InputError("Enter what you counted, in whole cents (0 or more).", "countedCents");
  }
  const expected = await balanceOf(scope, CASH_CODE, input.date);
  const diff = counted - expected;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, MAX_NOTE) || null : null;
  let entryId: string | null = null;
  if (diff !== 0) {
    const code =
      typeof input.accountCode === "string" && input.accountCode.trim()
        ? input.accountCode.trim()
        : diff < 0
          ? CASH_SHORT_CODE
          : CASH_OVER_CODE;
    if (!/^[1-7]\d{2,7}$/.test(code) || code === CASH_CODE) throw new InputError("Choose an account for the difference.", "accountCode");
    const cash = await accountByCode(scope, CASH_CODE);
    const other = await accountByCode(scope, code);
    const abs = Math.abs(diff);
    const draft = await createDraft(
      scope,
      {
        journalId: await journalOfKind(scope, "cash"),
        date: input.date,
        description: `Cash count: ${diff < 0 ? "short" : "over"} by ${(abs / 100).toFixed(2)}${note ? `, ${note}` : ""}`.slice(0, MAX_NOTE),
        lines: [
          { accountId: diff > 0 ? cash : other, debitCents: abs, creditCents: 0 },
          { accountId: diff > 0 ? other : cash, debitCents: 0, creditCents: abs },
        ],
      },
      by,
      now,
      { source: "cash-count" },
    );
    entryId = (await postEntry(scope, draft.id, by, now)).id;
  }
  const id = randomUUID();
  await scope
    .insertInto("ledger_cash_counts", {
      id,
      count_date: input.date,
      counted_cents: counted,
      expected_cents: expected,
      difference_cents: diff,
      entry_id: entryId,
      note,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  return { id, date: input.date, countedCents: counted, expectedCents: expected, differenceCents: diff, entryId, note };
}

export async function listCashCounts(scope: CompanyScope, limit = 50): Promise<CashCount[]> {
  const rows = await scope
    .selectFrom("ledger_cash_counts")
    .selectAll()
    .orderBy("count_date", "desc")
    .orderBy("created_at", "desc")
    .limit(limit)
    .execute();
  return rows.map((r) => ({
    id: r.id,
    date: r.count_date,
    countedCents: Number(r.counted_cents),
    expectedCents: Number(r.expected_cents),
    differenceCents: Number(r.difference_cents),
    entryId: r.entry_id,
    note: r.note,
  }));
}
