import { InputError, type CompanyScope } from "@foodcost/db";
import { createDraft, postEntry } from "./books.ts";
import { isIsoDate } from "./dates.ts";
import { CASH_CODE } from "./sales.ts";
import { CASH_OVER_CODE, CASH_SHORT_CODE } from "./bank.ts";

/*
 * The till's cash counts (contract 0.7.0). A till counts its drawer when the day closes and tells Foodcost the difference between
 * what the drawer should hold (the till's own figure) and what was counted. This file reads those events and books a difference in
 * the cash book. It is the same shape as a count typed by hand (`countCash` in bank.ts), with one difference: the figure to compare
 * with is the till's, not the books' balance, because the takings are booked per day and may not be booked yet. A count is booked
 * once; to book it again, take the entry back first.
 */
const EVENT = "till.cash_counted";
const SOURCE = "till-cash-count";

export interface TillCashCount {
  countId: string;
  date: string;
  siteId: string | null;
  terminalId: string;
  staffId: string | null;
  expectedCents: number;
  countedCents: number;
  differenceCents: number;
  leftInDrawerCents: number;
  note: string | null;
  /** The entry that booked the difference, or null while it waits (and for a count with no difference). */
  entryId: string | null;
  /** True when the difference needs no entry or was booked. */
  settled: boolean;
}

interface Payload {
  countId: string;
  terminalId: string;
  staffId: string | null;
  expectedCents: number;
  countedCents: number;
  differenceCents: number;
  leftInDrawerCents: number;
  note: string | null;
}

async function bookedEntry(scope: CompanyScope, countId: string): Promise<string | null> {
  const found = await scope
    .selectFrom("ledger_entries")
    .select("id")
    .where("source", "=", SOURCE)
    .where("source_id", "=", countId)
    .execute();
  for (const e of found) {
    const back = (await scope.selectFrom("ledger_entries").select("id").where("reverses_id", "=", e.id).execute())[0];
    if (!back) return e.id;
  }
  return null;
}

/** The counts the tills made in a period, newest first, with whether each difference is in the books. */
export async function listTillCashCounts(scope: CompanyScope, input: { from?: unknown; to?: unknown } = {}): Promise<TillCashCount[]> {
  let q = scope
    .selectFrom("events")
    .select(["payload", "business_date", "site_id", "at"])
    .where("type", "=", EVENT)
    .where("training", "=", 0);
  if (input.from !== undefined) {
    if (!isIsoDate(input.from)) throw new InputError("Choose the first day.", "from");
    q = q.where("business_date", ">=", input.from);
  }
  if (input.to !== undefined) {
    if (!isIsoDate(input.to)) throw new InputError("Choose the last day.", "to");
    q = q.where("business_date", "<=", input.to);
  }
  const rows = await q.orderBy("business_date", "desc").orderBy("at", "desc").execute();
  const out: TillCashCount[] = [];
  for (const r of rows) {
    let p: Payload;
    try {
      p = JSON.parse(r.payload) as Payload;
    } catch {
      continue;
    }
    const entryId = await bookedEntry(scope, p.countId);
    out.push({
      countId: p.countId,
      date: String(r.business_date),
      siteId: r.site_id ?? null,
      terminalId: p.terminalId,
      staffId: p.staffId,
      expectedCents: p.expectedCents,
      countedCents: p.countedCents,
      differenceCents: p.differenceCents,
      leftInDrawerCents: p.leftInDrawerCents,
      note: p.note,
      entryId,
      settled: p.differenceCents === 0 || entryId !== null,
    });
  }
  return out;
}

/** Books the difference of one till count: a shortage as a cost, a surplus as other income, against the cash account. */
export async function bookTillCashCount(
  scope: CompanyScope,
  input: { countId?: unknown; accountCode?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<{ entryId: string }> {
  if (typeof input.countId !== "string" || !input.countId) throw new InputError("Choose the count.", "countId");
  const count = (await listTillCashCounts(scope)).find((c) => c.countId === input.countId);
  if (!count) throw new InputError("That count was not found.", "countId");
  if (count.differenceCents === 0) throw new InputError("That count had no difference: there is nothing to book.", "countId");
  if (count.entryId)
    throw new InputError("The difference of this count is booked already. Take that entry back first to book it again.", "countId");
  const diff = count.differenceCents;
  const code =
    typeof input.accountCode === "string" && input.accountCode.trim()
      ? input.accountCode.trim()
      : diff < 0
        ? CASH_SHORT_CODE
        : CASH_OVER_CODE;
  if (!/^[1-7]\d{2,7}$/.test(code) || code === CASH_CODE) throw new InputError("Choose an account for the difference.", "accountCode");
  const cash = await accountId(scope, CASH_CODE);
  const other = await accountId(scope, code);
  const journal = (
    await scope.selectFrom("ledger_journals").select(["id", "archived_at"]).where("kind", "=", "cash").orderBy("code").execute()
  ).find((j) => j.archived_at == null);
  if (!journal) throw new InputError("There is no cash journal. Set up the books first.");
  const abs = Math.abs(diff);
  const draft = await createDraft(
    scope,
    {
      journalId: journal.id,
      date: count.date,
      description:
        `Till cash count ${count.terminalId}: ${diff < 0 ? "short" : "over"} by ${(abs / 100).toFixed(2)}${count.note ? `, ${count.note}` : ""}`.slice(
          0,
          300,
        ),
      lines: [
        { accountId: diff > 0 ? cash : other, debitCents: abs, creditCents: 0 },
        { accountId: diff > 0 ? other : cash, debitCents: 0, creditCents: abs },
      ],
    },
    by,
    now,
    { source: SOURCE, sourceId: count.countId },
  );
  return { entryId: (await postEntry(scope, draft.id, by, now)).id };
}

async function accountId(scope: CompanyScope, code: string): Promise<string> {
  const a = (await scope.selectFrom("ledger_accounts").select(["id", "archived_at"]).where("code", "=", code).execute())[0];
  if (!a || a.archived_at != null) throw new InputError(`Account ${code} is missing. Add it under Accounts first.`);
  return a.id;
}
