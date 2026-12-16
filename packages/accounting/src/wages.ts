import { createHash } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { centsOf, dateOf, findColumn, readText, splitCsv } from "./bank-read.ts";
import { createDraft, listAccounts, listJournals } from "./books.ts";
import { CENTS_MAX, LINES_MAX, unbalance } from "./entry.ts";

/*
 * Wages in the books (ADR 0035, phase 6; A10: no pay engine). The social secretariat works the wages out; Foodcost only takes over
 * what the secretariat's accounting file (the "wage journal") says to book: one draft entry in the miscellaneous journal that a person
 * looks at and posts. The file is a CSV with an account column and debit and credit columns (or one signed amount, a positive amount
 * being a debit), and optionally a date and a description. We have not seen a real secretariat's file: these headings are a guess at
 * what they export, and a file that does not fit is refused with the reason, not half read. Several lines on one account (per
 * employee, say) are added into one line per account and side.
 */
export interface WageLine {
  code: string;
  debitCents: number;
  creditCents: number;
  text: string | null;
}
export interface WageJournal {
  date: string | null;
  lines: WageLine[];
  skipped: { row: number; reason: string }[];
}

const HEADS = {
  account: [
    "account",
    "accountcode",
    "account code",
    "rekening",
    "rekeningnummer",
    "grootboek",
    "grootboekrekening",
    "compte",
    "compte général",
    "code",
    "konto",
  ],
  debit: ["debit", "debet", "débit", "soll"],
  credit: ["credit", "crédit", "kredit", "haben"],
  amount: ["amount", "bedrag", "montant", "betrag"],
  date: ["date", "datum", "période", "periode", "period"],
  text: ["description", "omschrijving", "libellé", "text", "tekst", "label", "naam", "name"],
};

export function readWageJournal(bytes: Uint8Array): WageJournal {
  if (bytes.length > 2 * 1024 * 1024) throw new InputError("That file is too large (2 MB at most).");
  const t = readText(bytes);
  const first = t.split(/\r?\n/)[0] ?? "";
  const delim = [";", "\t", ","].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows = splitCsv(t, delim);
  const head = rows[0] ?? [];
  const at = {
    account: findColumn(head, HEADS.account),
    debit: findColumn(head, HEADS.debit),
    credit: findColumn(head, HEADS.credit),
    amount: findColumn(head, HEADS.amount),
    date: findColumn(head, HEADS.date),
    text: findColumn(head, HEADS.text),
  };
  if (at.account < 0 || (at.amount < 0 && at.debit < 0 && at.credit < 0)) {
    throw new InputError(
      "The first row must name an account column and debit and credit columns (Account, Debit and Credit, or Rekening, Debet and Credit).",
    );
  }
  const lines: WageLine[] = [];
  const skipped: WageJournal["skipped"] = [];
  const dates = new Set<string>();
  rows.slice(1).forEach((c, i) => {
    const row = i + 2;
    const code = (c[at.account] ?? "").replace(/[\s.]/g, "");
    if (!/^\d{3,8}$/.test(code)) return void skipped.push({ row, reason: "The account number could not be read." });
    let debit = 0;
    let credit = 0;
    if (at.amount >= 0) {
      const v = centsOf(c[at.amount] ?? "");
      if (v == null) return void skipped.push({ row, reason: "The amount could not be read." });
      if (v >= 0) debit = v;
      else credit = -v;
    } else {
      const d = at.debit >= 0 && (c[at.debit] ?? "").trim() ? centsOf(c[at.debit]!) : 0;
      const k = at.credit >= 0 && (c[at.credit] ?? "").trim() ? centsOf(c[at.credit]!) : 0;
      if (d == null || k == null) return void skipped.push({ row, reason: "The amount could not be read." });
      debit = d;
      credit = k;
      if (debit < 0) [debit, credit] = [credit, -debit]; // a negative debit is a credit
      if (credit < 0) [debit, credit] = [debit - credit, 0];
    }
    if (debit === 0 && credit === 0) return;
    if (debit > CENTS_MAX || credit > CENTS_MAX) return void skipped.push({ row, reason: "That amount is too large." });
    const date = at.date >= 0 ? dateOf(c[at.date] ?? "") : null;
    if (date) dates.add(date);
    lines.push({
      code,
      debitCents: debit,
      creditCents: credit,
      text: at.text >= 0 ? (c[at.text] ?? "").trim().slice(0, 200) || null : null,
    });
  });
  const day = [...dates].sort().pop() ?? null; // the latest date: wages belong to the end of their period
  return { date: day, lines, skipped };
}

/** Our account for a code in the file: the same code, or a longer one (620000) cut back one digit at a time down to three. */
export function ourCode(code: string, have: ReadonlySet<string>): string | null {
  for (let n = code.length; n >= 3; n--) {
    const c = code.slice(0, n);
    if (have.has(c) && (n === code.length || /^0*$/.test(code.slice(n)))) return c;
  }
  return null;
}

export interface WageImport {
  entryId: string;
  date: string;
  lines: { code: string; name: string; debitCents: number; creditCents: number }[];
  skipped: WageJournal["skipped"];
}

/** Reads a wage journal and saves it as a draft entry. Nothing is posted: a person looks at it first. The same file twice is refused. */
export async function importWageJournal(
  scope: CompanyScope,
  file: { bytes: Uint8Array },
  input: { date?: unknown; description?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<WageImport> {
  const wj = readWageJournal(file.bytes);
  if (wj.lines.length === 0)
    throw new InputError(wj.skipped[0] ? `Nothing could be read: ${wj.skipped[0].reason}` : "No lines were found in that file.");
  const date = typeof input.date === "string" && input.date ? input.date : wj.date;
  if (!date || !dateOf(date)) throw new InputError("Choose the date of the wages (the file has none).", "date");
  const accounts = (await listAccounts(scope)).filter((a) => !a.archived);
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const have = new Set(byCode.keys());
  const merged = new Map<string, { debitCents: number; creditCents: number }>();
  const unknown = new Set<string>();
  for (const l of wj.lines) {
    const code = ourCode(l.code, have);
    if (!code) {
      unknown.add(l.code);
      continue;
    }
    const m = merged.get(code) ?? { debitCents: 0, creditCents: 0 };
    m.debitCents += l.debitCents;
    m.creditCents += l.creditCents;
    merged.set(code, m);
  }
  if (unknown.size)
    throw new InputError(
      `The books have no account for ${[...unknown].slice(0, 8).join(", ")}. Add them under Accounts first, then read the file again.`,
    );
  const lines = [...merged.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([code, v]) => {
      const net = v.debitCents - v.creditCents; // one side per account
      return { code, name: byCode.get(code)!.name, debitCents: Math.max(net, 0), creditCents: Math.max(-net, 0) };
    })
    .filter((l) => l.debitCents || l.creditCents);
  if (lines.length > LINES_MAX) throw new InputError("That file has too many accounts for one entry.");
  const off = unbalance(lines);
  if (off !== 0)
    throw new InputError(
      `The file does not balance: debits and credits differ by ${(Math.abs(off) / 100).toFixed(2)}. Ask the secretariat for the full file.`,
    );
  const print = createHash("sha256")
    .update(JSON.stringify([date, lines.map((l) => [l.code, l.debitCents, l.creditCents])]))
    .digest("hex");
  const same = await scope.selectFrom("ledger_entries").select("id").where("source", "=", "wages").where("source_id", "=", print).execute();
  if (same.length) throw new InputError("This wage journal was read before.");
  const journal = (await listJournals(scope)).find((j) => j.kind === "misc" && !j.archived);
  if (!journal) throw new InputError("There is no miscellaneous journal. Set up the books first.");
  const description =
    typeof input.description === "string" && input.description.trim()
      ? input.description.trim().slice(0, 300)
      : `Wages ${date.slice(0, 7)}`;
  const draft = await createDraft(
    scope,
    {
      journalId: journal.id,
      date,
      description,
      lines: lines.map((l) => ({ accountId: byCode.get(l.code)!.id, debitCents: l.debitCents, creditCents: l.creditCents })),
    },
    by,
    now,
    { source: "wages", sourceId: print },
  );
  return { entryId: draft.id, date, lines, skipped: wj.skipped };
}
