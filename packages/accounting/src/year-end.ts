import { InputError, type CompanyScope } from "@foodcost/db";
import { addYear, closeYear, createDraft, listAccounts, listJournals, listYears, postEntry, trialBalance } from "./books.ts";
import { addDays } from "./dates.ts";

/*
 * Year end (ADR 0035, phase 7). `yearEndCheck` says what stands in the way of closing a financial year and what to look at first;
 * `closeAndCarry` posts the opening entry of the next year and closes the year. Nothing is deleted or zeroed in the closed year: its
 * books stay as they were, and the next year starts from one opening entry (source `opening`) that carries the balance sheet accounts
 * (classes 1 to 5) and the result of the year to 140 (profit) or 141 (loss), carried forward. How the result is shared out is for the
 * general meeting and the accountant; the annual accounts for the National Bank and the corporate tax return stay with the accountant.
 */
export interface YearItem {
  /** `block` stops the closing; `warn` is worth a look; `info` is a figure. */
  level: "block" | "warn" | "info";
  key: "drafts" | "earlierOpen" | "bankOpen" | "billsOpen" | "salesOpen" | "vatUnfiled" | "result";
  count: number;
  cents: number;
  detail: string | null;
}
export interface YearEnd {
  year: { id: string; start: string; end: string; closed: boolean };
  items: YearItem[];
  revenueCents: number;
  costsCents: number;
  /** Revenue less costs; negative is a loss. */
  resultCents: number;
  hasNext: boolean;
  canClose: boolean;
}

const classOf = (code: string) => Number(code[0]);

export async function yearEndCheck(scope: CompanyScope, yearId: string): Promise<YearEnd> {
  const years = await listYears(scope);
  const year = years.find((y) => y.id === yearId);
  if (!year) throw new InputError("That financial year does not exist.");
  const items: YearItem[] = [];
  const item = (level: YearItem["level"], key: YearItem["key"], count: number, cents = 0, detail: string | null = null) =>
    items.push({ level, key, count, cents, detail });

  const drafts = await scope
    .selectFrom("ledger_entries")
    .select("id")
    .where("year_id", "=", yearId)
    .where("status", "=", "draft")
    .execute();
  if (drafts.length) item("block", "drafts", drafts.length);
  const earlier = years.filter((y) => y.start < year.start && !y.closed);
  if (earlier.length) item("block", "earlierOpen", earlier.length, 0, earlier[0]!.end);

  const bank = await scope
    .selectFrom("ledger_bank_lines")
    .select(["amount_cents"])
    .where("status", "=", "open")
    .where("line_date", ">=", year.start)
    .where("line_date", "<=", year.end)
    .execute();
  if (bank.length)
    item(
      "warn",
      "bankOpen",
      bank.length,
      bank.reduce((n, r) => n + Math.abs(Number(r.amount_cents)), 0),
    );

  const owed = (rows: { kind: string; total_cents: number; settled: number }[]) => {
    const left = rows.filter((r) => r.kind !== "credit" && Number(r.total_cents) > Number(r.settled));
    return { count: left.length, cents: left.reduce((n, r) => n + Number(r.total_cents) - Number(r.settled), 0) };
  };
  const billRows = await scope
    .selectFrom("ledger_bills")
    .select(["kind", "total_cents", "paid_cents"])
    .where("bill_date", ">=", year.start)
    .where("bill_date", "<=", year.end)
    .execute();
  const bills = owed(billRows.map((r) => ({ kind: r.kind, total_cents: r.total_cents, settled: r.paid_cents })));
  if (bills.count) item("info", "billsOpen", bills.count, bills.cents);
  const saleRows = await scope
    .selectFrom("ledger_sales")
    .select(["kind", "total_cents", "received_cents"])
    .where("sale_date", ">=", year.start)
    .where("sale_date", "<=", year.end)
    .execute();
  const sales = owed(saleRows.map((r) => ({ kind: r.kind, total_cents: r.total_cents, settled: r.received_cents })));
  if (sales.count) item("info", "salesOpen", sales.count, sales.cents);

  // A month with VAT booked that no filing covers.
  const filed = await scope.selectFrom("ledger_vat_returns").select(["period_from", "period_to"]).execute();
  const vat = await scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .innerJoin("ledger_accounts", "ledger_accounts.id", "ledger_lines.account_id")
    .select("ledger_entries.date as date")
    .where("ledger_entries.year_id", "=", yearId)
    .where("ledger_entries.status", "=", "posted")
    .where("ledger_entries.source", "!=", "vat-return")
    .where("ledger_accounts.code", "in", ["411", "451"])
    .execute();
  const months = [...new Set(vat.map((v) => v.date.slice(0, 7)))].sort();
  const bare = months.filter((m) => !filed.some((f) => f.period_from.slice(0, 7) <= m && m <= f.period_to.slice(0, 7)));
  if (bare.length) item("warn", "vatUnfiled", bare.length, 0, bare.join(", "));

  const tb = await trialBalance(scope, yearId);
  let revenue = 0;
  let costs = 0;
  for (const r of tb.rows) {
    if (classOf(r.code) === 7) revenue += -r.balanceCents;
    if (classOf(r.code) === 6) costs += r.balanceCents;
  }
  item("info", "result", 0, revenue - costs);
  return {
    year: { id: year.id, start: year.start, end: year.end, closed: year.closed },
    items,
    revenueCents: revenue,
    costsCents: costs,
    resultCents: revenue - costs,
    hasNext: years.some((y) => y.start > year.start),
    canClose: !year.closed && !items.some((i) => i.level === "block"),
  };
}

/**
 * Posts the opening entry of the next year (made if it is not there yet) and closes this one. The opening entry carries the balances
 * of classes 1 to 5 and the result of the year to 140 or 141; a year with nothing in it gets no entry.
 */
export async function closeAndCarry(
  scope: CompanyScope,
  yearId: string,
  by: { userId: string },
  now = Date.now(),
): Promise<{ nextYearId: string; entryId: string | null }> {
  const check = await yearEndCheck(scope, yearId);
  if (check.year.closed) throw new InputError("That financial year is already closed.");
  const block = check.items.find((i) => i.level === "block");
  if (block) throw new InputError("Post or delete the drafts, and close the earlier years, first.");
  let years = await listYears(scope);
  if (!years.some((y) => y.start > check.year.start)) {
    await addYear(scope, {}, now);
    years = await listYears(scope);
  }
  const next = years.filter((y) => y.start > check.year.start).sort((a, b) => a.start.localeCompare(b.start))[0]!;
  if (next.start !== addDays(check.year.end, 1)) throw new InputError("The next financial year does not follow this one.");
  if (next.closed) throw new InputError("The next financial year is closed already.");
  const accounts = await listAccounts(scope);
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const tb = await trialBalance(scope, yearId);
  const lines: { accountId: string; debitCents: number; creditCents: number }[] = [];
  for (const r of tb.rows) {
    if (classOf(r.code) > 5 || r.balanceCents === 0) continue;
    lines.push({ accountId: r.accountId, debitCents: Math.max(r.balanceCents, 0), creditCents: Math.max(-r.balanceCents, 0) });
  }
  if (check.resultCents !== 0) {
    const code = check.resultCents > 0 ? "140" : "141";
    const a = byCode.get(code);
    if (!a || a.archived) throw new InputError(`Account ${code} is missing. Add it under Accounts first.`);
    lines.push({ accountId: a.id, debitCents: Math.max(-check.resultCents, 0), creditCents: Math.max(check.resultCents, 0) });
  }
  let entryId: string | null = null;
  if (lines.length) {
    const journal = (await listJournals(scope)).find((j) => j.kind === "misc" && !j.archived);
    if (!journal) throw new InputError("There is no miscellaneous journal. Set up the books first.");
    const draft = await createDraft(
      scope,
      { journalId: journal.id, date: next.start, description: `Opening balances ${next.start}`, lines },
      by,
      now,
      { source: "opening", sourceId: yearId },
    );
    entryId = (await postEntry(scope, draft.id, by, now)).id;
  }
  await closeYear(scope, yearId, now);
  return { nextYearId: next.id, entryId };
}
