import { randomUUID } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import {
  isAccountCode,
  isAccountKind,
  kindOfCode,
  STARTING_CHART,
  STARTING_JOURNALS,
  type AccountKind,
  type JournalKind,
} from "./chart.ts";
import { addDays, dayOf, isIsoDate, yearEndFor } from "./dates.ts";
import { cleanLines, DESCRIPTION_MAX, entryRef, reversed, unbalance, type CleanLine } from "./entry.ts";

/*
 * The books of a business (ADR 0035): accounts, journals, financial years and entries. An entry is a draft until it is
 * posted. Posting gives it the next number of its journal and year, which runs without gaps, and from then on the
 * database refuses every change to it and its lines (migration 0065). A mistake is put right with a reversal and a new
 * entry. A closed year takes no entries. Amounts are whole cents.
 */
export interface Account {
  id: string;
  code: string;
  name: string;
  kind: AccountKind;
  archived: boolean;
}
export interface Journal {
  id: string;
  code: string;
  name: string;
  kind: JournalKind;
  archived: boolean;
}
export interface Year {
  id: string;
  start: string;
  end: string;
  closed: boolean;
}
export interface EntryLine {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debitCents: number;
  creditCents: number;
  description: string | null;
  vatCode: string | null;
  siteId: string | null;
}
export interface Entry {
  id: string;
  journalId: string;
  journalCode: string;
  yearId: string;
  date: string;
  number: number | null;
  /** "PUR/2027/0012", or "PUR draft". */
  ref: string;
  status: "draft" | "posted";
  description: string;
  reversesId: string | null;
  /** Set once another entry takes this one back. */
  reversedById: string | null;
  source: string;
  sourceId: string | null;
  totalCents: number;
  createdBy: string;
  createdAt: number;
  postedBy: string | null;
  postedAt: number | null;
  lines?: EntryLine[];
}

const text = (x: unknown, field: string, what: string, max = 120): string => {
  const v = typeof x === "string" ? x.trim() : "";
  if (!v) throw new InputError(`Write the ${what}.`, field);
  if (v.length > max) throw new InputError(`Keep the ${what} under ${max} characters.`, field);
  return v;
};

// ---------------------------------------------------------------- accounts, journals, years

export async function listAccounts(scope: CompanyScope): Promise<Account[]> {
  const rows = await scope.selectFrom("ledger_accounts").selectAll().orderBy("code").execute();
  return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, kind: r.kind as AccountKind, archived: r.archived_at != null }));
}

export async function listJournals(scope: CompanyScope): Promise<Journal[]> {
  const rows = await scope.selectFrom("ledger_journals").selectAll().orderBy("code").execute();
  return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, kind: r.kind as JournalKind, archived: r.archived_at != null }));
}

export async function listYears(scope: CompanyScope): Promise<Year[]> {
  const rows = await scope.selectFrom("ledger_years").selectAll().orderBy("start_date").execute();
  return rows.map((r) => ({ id: r.id, start: r.start_date, end: r.end_date, closed: r.closed_at != null }));
}

/** Whether the books have been set up: at least one account. */
export const booksExist = async (scope: CompanyScope): Promise<boolean> =>
  (await scope.selectFrom("ledger_accounts").select("id").limit(1).execute()).length > 0;

/**
 * Starts the books: the starting chart, the five journals and the first financial year. `start` is the first day of the
 * year (a business that has not decided gets 1 January of this year); `end` is its last day, a year later less a day
 * unless given. Done once.
 */
export async function setUpBooks(scope: CompanyScope, input: { start?: unknown; end?: unknown }, now = Date.now()): Promise<Year> {
  if (await booksExist(scope)) throw new InputError("The books are already set up.");
  const start = input.start == null || input.start === "" ? `${dayOf(now).slice(0, 4)}-01-01` : input.start;
  if (!isIsoDate(start)) throw new InputError("Choose the first day of the financial year.", "start");
  const end = input.end == null || input.end === "" ? yearEndFor(start) : input.end;
  if (!isIsoDate(end)) throw new InputError("Choose the last day of the financial year.", "end");
  checkYearLength(start, end);
  for (const a of STARTING_CHART)
    await scope
      .insertInto("ledger_accounts", {
        id: randomUUID(),
        code: a.code,
        name: a.name,
        kind: kindOfCode(a.code),
        archived_at: null,
        created_at: now,
      })
      .execute();
  for (const j of STARTING_JOURNALS)
    await scope
      .insertInto("ledger_journals", { id: randomUUID(), code: j.code, name: j.name, kind: j.kind, archived_at: null, created_at: now })
      .execute();
  const id = randomUUID();
  await scope.insertInto("ledger_years", { id, start_date: start, end_date: end, closed_at: null, created_at: now }).execute();
  return { id, start, end, closed: false };
}

/** A first financial year may run up to 18 months in Belgium; every year here is held to that. */
function checkYearLength(start: string, end: string): void {
  if (end < start) throw new InputError("The year cannot end before it starts.", "end");
  if (end > addDays(yearEndFor(start), 183)) throw new InputError("A financial year is at most 18 months.", "end");
}

export async function addAccount(
  scope: CompanyScope,
  input: { code?: unknown; name?: unknown; kind?: unknown },
  now = Date.now(),
): Promise<Account> {
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!isAccountCode(code)) throw new InputError("An account number is 3 to 8 digits and starts with 1 to 7.", "code");
  const name = text(input.name, "name", "name of the account");
  const kind = input.kind == null || input.kind === "" ? kindOfCode(code) : input.kind;
  if (!isAccountKind(kind)) throw new InputError("Choose what kind of account it is.", "kind");
  const same = await scope.selectFrom("ledger_accounts").select("id").where("code", "=", code).execute();
  if (same.length) throw new InputError("There is already an account with that number.", "code");
  const id = randomUUID();
  await scope.insertInto("ledger_accounts", { id, code, name, kind, archived_at: null, created_at: now }).execute();
  return { id, code, name, kind, archived: false };
}

/** Renames an account. Its number never changes, so every entry and export keeps meaning what it meant. */
export async function renameAccount(scope: CompanyScope, id: string, input: { name?: unknown }): Promise<void> {
  const name = text(input.name, "name", "name of the account");
  const n = await scope.updateTable("ledger_accounts").set({ name }).where("id", "=", id).executeTakeFirst();
  if (!Number(n.numUpdatedRows)) throw new InputError("That account does not exist.");
}

/** Hides an account from new entries. Entries that use it stay as they are. */
export async function archiveAccount(scope: CompanyScope, id: string, archived: boolean, now = Date.now()): Promise<void> {
  const n = await scope
    .updateTable("ledger_accounts")
    .set({ archived_at: archived ? now : null })
    .where("id", "=", id)
    .executeTakeFirst();
  if (!Number(n.numUpdatedRows)) throw new InputError("That account does not exist.");
}

/** Adds the next financial year: it starts the day after the last one ends. */
export async function addYear(scope: CompanyScope, input: { end?: unknown }, now = Date.now()): Promise<Year> {
  const years = await listYears(scope);
  const last = years[years.length - 1];
  if (!last) throw new InputError("Set up the books first.");
  const start = addDays(last.end, 1);
  const end = input.end == null || input.end === "" ? yearEndFor(start) : input.end;
  if (!isIsoDate(end)) throw new InputError("Choose the last day of the financial year.", "end");
  checkYearLength(start, end);
  const id = randomUUID();
  await scope.insertInto("ledger_years", { id, start_date: start, end_date: end, closed_at: null, created_at: now }).execute();
  return { id, start, end, closed: false };
}

/** Closes a financial year: nothing more is booked in it. Refused while a draft is still in it. Reopening is not offered. */
export async function closeYear(scope: CompanyScope, yearId: string, now = Date.now()): Promise<void> {
  const year = (await scope.selectFrom("ledger_years").selectAll().where("id", "=", yearId).execute())[0];
  if (!year) throw new InputError("That financial year does not exist.");
  if (year.closed_at != null) throw new InputError("That financial year is already closed.");
  const earlier = await scope
    .selectFrom("ledger_years")
    .select("id")
    .where("start_date", "<", year.start_date)
    .where("closed_at", "is", null)
    .execute();
  if (earlier.length) throw new InputError("Close the earlier years first.");
  const drafts = await scope
    .selectFrom("ledger_entries")
    .select("id")
    .where("year_id", "=", yearId)
    .where("status", "=", "draft")
    .execute();
  if (drafts.length)
    throw new InputError(`Post or delete the ${drafts.length} draft ${drafts.length === 1 ? "entry" : "entries"} in this year first.`);
  await scope.updateTable("ledger_years").set({ closed_at: now }).where("id", "=", yearId).execute();
}

// ---------------------------------------------------------------- entries

export interface DraftInput {
  journalId?: unknown;
  date?: unknown;
  description?: unknown;
  lines?: unknown;
}
/** What only code inside the server passes (links from other parts), never a route's body. */
export interface EntryOrigin {
  source?: string;
  sourceId?: string | null;
  reversesId?: string | null;
}

async function yearOn(scope: CompanyScope, date: string) {
  const rows = await scope.selectFrom("ledger_years").selectAll().where("start_date", "<=", date).where("end_date", ">=", date).execute();
  const year = rows[0];
  if (!year) throw new InputError(`No financial year covers ${date}. Add the year first.`, "date");
  if (year.closed_at != null) throw new InputError("That financial year is closed.", "date");
  return year;
}

async function checkAccounts(scope: CompanyScope, lines: CleanLine[], mustBeActive: boolean): Promise<void> {
  const ids = [...new Set(lines.map((l) => l.accountId))];
  const found = await scope.selectFrom("ledger_accounts").select(["id", "archived_at", "code"]).where("id", "in", ids).execute();
  for (const id of ids) {
    const a = found.find((f) => f.id === id);
    if (!a) throw new InputError("One of the accounts does not exist.", "lines");
    if (mustBeActive && a.archived_at != null)
      throw new InputError(`Account ${a.code} is hidden: choose another or show it again.`, "lines");
  }
}

async function writeLines(scope: CompanyScope, entryId: string, lines: CleanLine[]): Promise<void> {
  let position = 0;
  for (const l of lines)
    await scope
      .insertInto("ledger_lines", {
        id: randomUUID(),
        entry_id: entryId,
        position: position++,
        account_id: l.accountId,
        debit_cents: l.debitCents,
        credit_cents: l.creditCents,
        description: l.description,
        vat_code: l.vatCode,
        site_id: l.siteId,
      })
      .execute();
}

async function cleanDraft(scope: CompanyScope, input: DraftInput) {
  const date = input.date;
  if (!isIsoDate(date)) throw new InputError("Choose the date of the entry.", "date");
  const description = text(input.description, "description", "description", DESCRIPTION_MAX);
  const journalId = typeof input.journalId === "string" ? input.journalId : "";
  const journal = (await scope.selectFrom("ledger_journals").selectAll().where("id", "=", journalId).execute())[0];
  if (!journal || journal.archived_at != null) throw new InputError("Choose a journal.", "journalId");
  const year = await yearOn(scope, date);
  const lines = cleanLines(input.lines);
  await checkAccounts(scope, lines, false);
  const sites = [...new Set(lines.map((l) => l.siteId).filter((s): s is string => !!s))];
  if (sites.length) {
    const have = await scope.selectFrom("sites").select("id").where("id", "in", sites).execute();
    if (have.length !== sites.length) throw new InputError("One of the sites does not exist.", "lines");
  }
  return { date, description, journal, year, lines };
}

/** Saves an entry as a draft: it may be unbalanced, and it has no number yet. */
export async function createDraft(
  scope: CompanyScope,
  input: DraftInput,
  by: { userId: string },
  now = Date.now(),
  origin: EntryOrigin = {},
): Promise<Entry> {
  const d = await cleanDraft(scope, input);
  const id = randomUUID();
  await scope
    .insertInto("ledger_entries", {
      id,
      journal_id: d.journal.id,
      year_id: d.year.id,
      date: d.date,
      number: null,
      status: "draft",
      description: d.description,
      reverses_id: origin.reversesId ?? null,
      source: origin.source ?? "manual",
      source_id: origin.sourceId ?? null,
      created_by: by.userId,
      created_at: now,
      posted_by: null,
      posted_at: null,
    })
    .execute();
  await writeLines(scope, id, d.lines);
  return getEntry(scope, id);
}

async function draftRow(scope: CompanyScope, id: string) {
  const row = (await scope.selectFrom("ledger_entries").selectAll().where("id", "=", id).execute())[0];
  if (!row) throw new InputError("That entry does not exist.");
  if (row.status !== "draft") throw new InputError("A posted entry cannot be changed. Reverse it and make a new one.");
  return row;
}

export async function updateDraft(scope: CompanyScope, id: string, input: DraftInput): Promise<Entry> {
  await draftRow(scope, id);
  const d = await cleanDraft(scope, input);
  await scope
    .updateTable("ledger_entries")
    .set({ journal_id: d.journal.id, year_id: d.year.id, date: d.date, description: d.description })
    .where("id", "=", id)
    .execute();
  await scope.deleteFrom("ledger_lines").where("entry_id", "=", id).execute();
  await writeLines(scope, id, d.lines);
  return getEntry(scope, id);
}

export async function deleteDraft(scope: CompanyScope, id: string): Promise<void> {
  await draftRow(scope, id);
  await scope.deleteFrom("ledger_lines").where("entry_id", "=", id).execute();
  await scope.deleteFrom("ledger_entries").where("id", "=", id).execute();
}

/**
 * Posts a draft: it must balance, its year must be open and its accounts shown. It gets the next number of its journal
 * and year; two posts at once cannot take the same one (a lock on the journal and year, and a unique index behind it).
 */
export async function postEntry(scope: CompanyScope, id: string, by: { userId: string }, now = Date.now()): Promise<Entry> {
  const row = await draftRow(scope, id);
  const year = (await scope.selectFrom("ledger_years").selectAll().where("id", "=", row.year_id).execute())[0]!;
  if (year.closed_at != null) throw new InputError("That financial year is closed.");
  const lines = (await scope.selectFrom("ledger_lines").selectAll().where("entry_id", "=", id).execute()).map((l): CleanLine => ({
    accountId: l.account_id,
    debitCents: Number(l.debit_cents),
    creditCents: Number(l.credit_cents),
    description: l.description,
    vatCode: l.vat_code,
    siteId: l.site_id,
  }));
  if (lines.length < 2) throw new InputError("An entry needs at least two lines.");
  const off = unbalance(lines);
  if (off !== 0) {
    const eur = (Math.abs(off) / 100).toFixed(2);
    throw new InputError(`The entry does not balance: ${off > 0 ? "debits are" : "credits are"} ${eur} more.`);
  }
  await checkAccounts(scope, lines, true);
  await scope.lock(`books:${row.journal_id}:${row.year_id}`);
  const last = await scope
    .selectFrom("ledger_entries")
    .select((eb) => eb.fn.max("number").as("n"))
    .where("journal_id", "=", row.journal_id)
    .where("year_id", "=", row.year_id)
    .execute();
  const number = Number(last[0]?.n ?? 0) + 1;
  await scope
    .updateTable("ledger_entries")
    .set({ status: "posted", number, posted_by: by.userId, posted_at: now })
    .where("id", "=", id)
    .where("status", "=", "draft")
    .execute();
  return getEntry(scope, id);
}

/**
 * Takes a posted entry back with a new posted entry: the same lines, debits and credits swapped, on `date` (today when
 * not given). An entry is reversed once, and a reversal is not reversed: put right what is wrong with a new entry.
 */
export async function reverseEntry(
  scope: CompanyScope,
  id: string,
  input: { date?: unknown; description?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<Entry> {
  const original = await getEntry(scope, id);
  if (original.status !== "posted") throw new InputError("Only a posted entry can be reversed. Delete the draft instead.");
  if (original.reversesId) throw new InputError("This entry is itself a reversal. Make a new entry instead.");
  if (original.reversedById) throw new InputError("This entry was already reversed.");
  const date = input.date == null || input.date === "" ? dayOf(now) : input.date;
  const description =
    typeof input.description === "string" && input.description.trim()
      ? input.description
      : `Reversal of ${original.ref}: ${original.description}`.slice(0, DESCRIPTION_MAX);
  const lines = reversed(
    original.lines!.map((l) => ({
      accountId: l.accountId,
      debitCents: l.debitCents,
      creditCents: l.creditCents,
      description: l.description,
      vatCode: l.vatCode,
      siteId: l.siteId,
    })),
  );
  const draft = await createDraft(scope, { journalId: original.journalId, date, description, lines }, by, now, {
    source: "reversal",
    reversesId: id,
  });
  return postEntry(scope, draft.id, by, now);
}

// ---------------------------------------------------------------- reading

type EntryRow = {
  id: string;
  journal_id: string;
  year_id: string;
  date: string;
  number: number | null;
  status: string;
  description: string;
  reverses_id: string | null;
  source: string;
  source_id: string | null;
  created_by: string;
  created_at: number;
  posted_by: string | null;
  posted_at: number | null;
};

async function entriesOf(scope: CompanyScope, rows: EntryRow[]): Promise<Entry[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const journals = new Map((await listJournals(scope)).map((j) => [j.id, j]));
  const years = new Map((await listYears(scope)).map((y) => [y.id, y]));
  const totals = new Map<string, number>();
  for (const l of await scope.selectFrom("ledger_lines").select(["entry_id", "debit_cents"]).where("entry_id", "in", ids).execute())
    totals.set(l.entry_id, (totals.get(l.entry_id) ?? 0) + Number(l.debit_cents));
  const back = new Map<string, string>();
  for (const r of await scope.selectFrom("ledger_entries").select(["id", "reverses_id"]).where("reverses_id", "in", ids).execute())
    back.set(r.reverses_id!, r.id);
  return rows.map((r) => {
    const journalCode = journals.get(r.journal_id)?.code ?? "?";
    const number = r.number == null ? null : Number(r.number);
    return {
      id: r.id,
      journalId: r.journal_id,
      journalCode,
      yearId: r.year_id,
      date: r.date,
      number,
      ref: entryRef(journalCode, years.get(r.year_id)?.start ?? r.date, number),
      status: r.status as Entry["status"],
      description: r.description,
      reversesId: r.reverses_id,
      reversedById: back.get(r.id) ?? null,
      source: r.source,
      sourceId: r.source_id,
      totalCents: totals.get(r.id) ?? 0,
      createdBy: r.created_by,
      createdAt: Number(r.created_at),
      postedBy: r.posted_by,
      postedAt: r.posted_at == null ? null : Number(r.posted_at),
    };
  });
}

export async function getEntry(scope: CompanyScope, id: string): Promise<Entry> {
  const row = (await scope.selectFrom("ledger_entries").selectAll().where("id", "=", id).execute())[0];
  if (!row) throw new InputError("That entry does not exist.");
  const [entry] = await entriesOf(scope, [row as EntryRow]);
  const accounts = new Map((await listAccounts(scope)).map((a) => [a.id, a]));
  const lines = await scope.selectFrom("ledger_lines").selectAll().where("entry_id", "=", id).orderBy("position").execute();
  entry!.lines = lines.map((l) => ({
    id: l.id,
    accountId: l.account_id,
    accountCode: accounts.get(l.account_id)?.code ?? "?",
    accountName: accounts.get(l.account_id)?.name ?? "",
    debitCents: Number(l.debit_cents),
    creditCents: Number(l.credit_cents),
    description: l.description,
    vatCode: l.vat_code,
    siteId: l.site_id,
  }));
  return entry!;
}

export interface EntryFilter {
  yearId?: string;
  journalId?: string;
  status?: "draft" | "posted";
  from?: string;
  to?: string;
  /** Page: entries before this one in the order shown. */
  before?: { date: string; id: string };
  limit?: number;
}

/** Entries, newest date first (drafts and posted), with their totals. */
export async function listEntries(scope: CompanyScope, f: EntryFilter = {}): Promise<{ entries: Entry[]; more: boolean }> {
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  let q = scope.selectFrom("ledger_entries").selectAll();
  if (f.yearId) q = q.where("year_id", "=", f.yearId);
  if (f.journalId) q = q.where("journal_id", "=", f.journalId);
  if (f.status) q = q.where("status", "=", f.status);
  if (f.from) q = q.where("date", ">=", f.from);
  if (f.to) q = q.where("date", "<=", f.to);
  if (f.before)
    q = q.where((eb) => eb.or([eb("date", "<", f.before!.date), eb.and([eb("date", "=", f.before!.date), eb("id", "<", f.before!.id)])]));
  const rows = await q
    .orderBy("date", "desc")
    .orderBy("id", "desc")
    .limit(limit + 1)
    .execute();
  const entries = await entriesOf(scope, rows.slice(0, limit) as EntryRow[]);
  return { entries, more: rows.length > limit };
}

export interface TrialRow {
  accountId: string;
  code: string;
  name: string;
  kind: AccountKind;
  debitCents: number;
  creditCents: number;
  /** Debits less credits. */
  balanceCents: number;
}

/** What each account holds from the posted entries of a year up to `to` (the year's last day when not given). */
export async function trialBalance(
  scope: CompanyScope,
  yearId: string,
  to?: string,
): Promise<{ rows: TrialRow[]; debitCents: number; creditCents: number }> {
  let q = scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .select(["ledger_lines.account_id as account_id", "ledger_lines.debit_cents as d", "ledger_lines.credit_cents as c"])
    .where("ledger_entries.year_id", "=", yearId)
    .where("ledger_entries.status", "=", "posted");
  if (to) q = q.where("ledger_entries.date", "<=", to);
  const sums = new Map<string, { d: number; c: number }>();
  for (const l of await q.execute()) {
    const s = sums.get(l.account_id) ?? { d: 0, c: 0 };
    s.d += Number(l.d);
    s.c += Number(l.c);
    sums.set(l.account_id, s);
  }
  const accounts = await listAccounts(scope);
  const rows: TrialRow[] = [];
  for (const a of accounts) {
    const s = sums.get(a.id);
    if (!s) continue;
    rows.push({ accountId: a.id, code: a.code, name: a.name, kind: a.kind, debitCents: s.d, creditCents: s.c, balanceCents: s.d - s.c });
  }
  return {
    rows,
    debitCents: rows.reduce((n, r) => n + r.debitCents, 0),
    creditCents: rows.reduce((n, r) => n + r.creditCents, 0),
  };
}

export interface LedgerLine {
  entryId: string;
  ref: string;
  date: string;
  description: string;
  lineDescription: string | null;
  debitCents: number;
  creditCents: number;
  /** Running balance, debits less credits, from the first line of the year. */
  balanceCents: number;
}

/** The posted lines on one account in a year, oldest first, with a running balance (the general ledger of that account). */
export async function accountLedger(scope: CompanyScope, accountId: string, yearId: string): Promise<LedgerLine[]> {
  const rows = await scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .select([
      "ledger_entries.id as entry_id",
      "ledger_entries.date as date",
      "ledger_entries.number as number",
      "ledger_entries.journal_id as journal_id",
      "ledger_entries.description as description",
      "ledger_lines.description as line_description",
      "ledger_lines.debit_cents as d",
      "ledger_lines.credit_cents as c",
    ])
    .where("ledger_lines.account_id", "=", accountId)
    .where("ledger_entries.year_id", "=", yearId)
    .where("ledger_entries.status", "=", "posted")
    .orderBy("ledger_entries.date")
    .orderBy("ledger_entries.journal_id")
    .orderBy("ledger_entries.number")
    .orderBy("ledger_lines.position")
    .execute();
  const journals = new Map((await listJournals(scope)).map((j) => [j.id, j.code]));
  const year = (await listYears(scope)).find((y) => y.id === yearId);
  let balance = 0;
  return rows.map((r) => {
    balance += Number(r.d) - Number(r.c);
    return {
      entryId: r.entry_id,
      ref: entryRef(journals.get(r.journal_id) ?? "?", year?.start ?? r.date, Number(r.number)),
      date: r.date,
      description: r.description,
      lineDescription: r.line_description,
      debitCents: Number(r.d),
      creditCents: Number(r.c),
      balanceCents: balance,
    };
  });
}

/**
 * Every posted line of a year in journal order, one row each, for the accountant: journal, number, date, account,
 * description, debit, credit, VAT code. Amounts are in euros with a point, the same in every file.
 */
export async function journalExport(
  scope: CompanyScope,
  yearId: string,
  journalId?: string,
): Promise<{ header: string[]; rows: string[][] }> {
  let q = scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .select([
      "ledger_entries.journal_id as journal_id",
      "ledger_entries.number as number",
      "ledger_entries.date as date",
      "ledger_entries.description as description",
      "ledger_lines.account_id as account_id",
      "ledger_lines.description as line_description",
      "ledger_lines.debit_cents as d",
      "ledger_lines.credit_cents as c",
      "ledger_lines.vat_code as vat",
    ])
    .where("ledger_entries.year_id", "=", yearId)
    .where("ledger_entries.status", "=", "posted");
  if (journalId) q = q.where("ledger_entries.journal_id", "=", journalId);
  const rows = await q.orderBy("ledger_entries.journal_id").orderBy("ledger_entries.number").orderBy("ledger_lines.position").execute();
  const journals = new Map((await listJournals(scope)).map((j) => [j.id, j.code]));
  const accounts = new Map((await listAccounts(scope)).map((a) => [a.id, a]));
  const eur = (cents: number) => (cents / 100).toFixed(2);
  return {
    header: ["Journal", "Number", "Date", "Account", "Account name", "Description", "Debit", "Credit", "VAT code"],
    rows: rows.map((r) => [
      journals.get(r.journal_id) ?? "",
      String(Number(r.number)),
      r.date,
      accounts.get(r.account_id)?.code ?? "",
      accounts.get(r.account_id)?.name ?? "",
      r.line_description ?? r.description,
      Number(r.d) ? eur(Number(r.d)) : "",
      Number(r.c) ? eur(Number(r.c)) : "",
      r.vat ?? "",
    ]),
  };
}
