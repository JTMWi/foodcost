import { randomUUID } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { createDraft, postEntry } from "./books.ts";
import { addDays, isIsoDate } from "./dates.ts";
import { vatOn, vatPercent } from "./vat.ts";

/*
 * The VAT return (ADR 0035, phase 5). It is worked out from the posted lines of the books for a month or a quarter and is never
 * stored as a result: asking again after a correction gives the corrected figures. Foodcost files nothing (A8): the return is a table
 * of grids to type in Intervat by hand, or a file to upload there. When it has been filed, `fileVatReturn` keeps what was filed and
 * moves the VAT accounts (451, 411) to what is owed (450) or to be recovered (412) in one entry.
 *
 * The grid numbers and their meaning follow a vendor's published list (the Belgian guides were not readable by us), so every figure
 * is shown with its grid and what it adds up, for the accountant to confirm before the first return is filed.
 */
export const GRID_MEANING: Record<string, string> = {
  "00": "Sales at 0% (and under special rules)",
  "01": "Sales at 6%",
  "02": "Sales at 12%",
  "03": "Sales at 21%",
  "49": "Credit notes issued, net",
  "54": "VAT due on sales (grids 01, 02, 03)",
  "59": "VAT you may deduct",
  "63": "VAT to give back on credit notes received",
  "64": "VAT to recover on credit notes issued",
  "71": "Amount to pay",
  "72": "Amount to get back",
  "81": "Purchases of goods and raw materials, net",
  "82": "Other purchases and services, net",
  "83": "Investments, net",
  "85": "Credit notes received, net",
};
/** Grids that carry a base (net) amount, a VAT amount, or a result: the Intervat file writes them in this order. */
export const GRID_ORDER = ["00", "01", "02", "03", "49", "54", "59", "63", "64", "71", "72", "81", "82", "83", "85"] as const;

export interface PeriodInput {
  year?: unknown;
  month?: unknown;
  quarter?: unknown;
}
export interface Period {
  from: string;
  to: string;
  /** "month" or "quarter". */
  kind: "month" | "quarter";
  year: number;
  /** The month (1 to 12) or the quarter (1 to 4). */
  number: number;
}
const pad = (n: number) => String(n).padStart(2, "0");

/** A month or a quarter of a year. A business files one or the other, so nothing else is accepted. */
export function periodOf(input: PeriodInput): Period {
  const year = input.year;
  if (typeof year !== "number" || !Number.isInteger(year) || year < 2000 || year > 2200) throw new InputError("Choose the year.", "year");
  const month = input.month;
  const quarter = input.quarter;
  if (month != null && quarter != null) throw new InputError("Choose a month or a quarter, not both.", "month");
  if (typeof month === "number" && Number.isInteger(month) && month >= 1 && month <= 12) {
    const last = addDays(`${month === 12 ? year + 1 : year}-${pad(month === 12 ? 1 : month + 1)}-01`, -1);
    return { from: `${year}-${pad(month)}-01`, to: last, kind: "month", year, number: month };
  }
  if (typeof quarter === "number" && Number.isInteger(quarter) && quarter >= 1 && quarter <= 4) {
    const first = (quarter - 1) * 3 + 1;
    const last = addDays(`${quarter === 4 ? year + 1 : year}-${pad(quarter === 4 ? 1 : first + 3)}-01`, -1);
    return { from: `${year}-${pad(first)}-01`, to: last, kind: "quarter", year, number: quarter };
  }
  throw new InputError("Choose a month (1 to 12) or a quarter (1 to 4).", "month");
}

export interface VatReturn {
  period: Period;
  /** Grid number to whole cents. Only grids that hold something are listed, except the results 71 and 72. */
  grids: Record<string, number>;
  /** Net sales under code X (outside VAT): not in a grid; look at them before filing. */
  outsideCents: number;
  /** Class 6 and 7 lines in the period without a VAT code, as they were typed by hand: they count in no grid. */
  withoutCode: number;
  /** What the rates give on the sales in grids 01 to 03, against what the books hold in grid 54, as a check. */
  check: { expected54Cents: number; differenceCents: number };
  /** Set when the period has already been filed. */
  filed: { id: string; filedOn: string; dueCents: number } | null;
  /** Where the figures are doubtful, in words. */
  doubts: string[];
}

const SALES_GRID: Record<string, string> = { A: "03", B: "02", C: "01", D: "00" };
/** The purchase grid of an account: investments 83, goods and raw materials 81, the rest 82. */
function purchaseGrid(accountCode: string): string {
  if (/^2[234]/.test(accountCode)) return "83";
  if (/^(30|60[01])/.test(accountCode)) return "81";
  return "82";
}

export async function vatReturn(scope: CompanyScope, input: PeriodInput): Promise<VatReturn> {
  const period = periodOf(input);
  const credits = new Set<string>();
  for (const r of await scope.selectFrom("ledger_sales").select("entry_id").where("kind", "=", "credit").execute()) credits.add(r.entry_id);
  for (const r of await scope.selectFrom("ledger_bills").select("entry_id").where("kind", "=", "credit").execute()) credits.add(r.entry_id);

  const rows = await scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .innerJoin("ledger_accounts", "ledger_accounts.id", "ledger_lines.account_id")
    .select([
      "ledger_entries.id as entry_id",
      "ledger_accounts.code as code",
      "ledger_lines.debit_cents as d",
      "ledger_lines.credit_cents as c",
      "ledger_lines.vat_code as vat",
    ])
    .where("ledger_entries.status", "=", "posted")
    // The settlement of an earlier filing moves the VAT accounts but is not a sale or a purchase.
    .where("ledger_entries.source", "!=", "vat-return")
    .where("ledger_entries.date", ">=", period.from)
    .where("ledger_entries.date", "<=", period.to)
    .execute();

  const g = new Map<string, number>();
  const add = (grid: string, cents: number) => g.set(grid, (g.get(grid) ?? 0) + cents);
  let outside = 0;
  let withoutCode = 0;
  for (const r of rows) {
    const d = Number(r.d);
    const c = Number(r.c);
    const credit = credits.has(r.entry_id);
    if (r.code === "451") {
      if (credit) add("64", d - c);
      else add("54", c - d);
    } else if (r.code === "411") {
      if (credit) add("63", c - d);
      else add("59", d - c);
    } else if (/^7/.test(r.code)) {
      if (!r.vat) {
        withoutCode += 1;
        continue;
      }
      const net = c - d;
      if (r.vat === "X") outside += net;
      else if (credit) add("49", -net);
      else if (SALES_GRID[r.vat]) add(SALES_GRID[r.vat]!, net);
    } else if (/^[236]/.test(r.code)) {
      if (!r.vat) {
        if (/^6/.test(r.code)) withoutCode += 1;
        continue;
      }
      if (!["A", "B", "C"].includes(r.vat)) continue;
      const net = d - c;
      if (credit) add("85", -net);
      else add(purchaseGrid(r.code), net);
    }
  }
  const tax = (g.get("54") ?? 0) + (g.get("63") ?? 0);
  const deduct = (g.get("59") ?? 0) + (g.get("64") ?? 0);
  const diff = tax - deduct;
  g.set("71", Math.max(diff, 0));
  g.set("72", Math.max(-diff, 0));
  const grids: Record<string, number> = {};
  for (const grid of GRID_ORDER) {
    const v = g.get(grid) ?? 0;
    if (v !== 0 || grid === "71" || grid === "72") grids[grid] = v;
  }
  let expected = 0;
  for (const [code, grid] of [
    ["A", "03"],
    ["B", "02"],
    ["C", "01"],
  ] as const) {
    const pct = vatPercent(code, period.to);
    if (pct != null) expected += vatOn(grids[grid] ?? 0, pct);
  }
  const done = (
    await scope
      .selectFrom("ledger_vat_returns")
      .selectAll()
      .where("period_from", "=", period.from)
      .where("period_to", "=", period.to)
      .execute()
  )[0];
  const doubts = [
    "The rates and grid numbers come from published lists, not the law text: the accountant confirms them before the first return.",
  ];
  if (outside !== 0) doubts.push("Sales outside VAT (code X) are in no grid. Check them before you file.");
  if (withoutCode > 0) doubts.push(`${withoutCode} lines of income or cost have no VAT code and count in no grid.`);
  return {
    period,
    grids,
    outsideCents: outside,
    withoutCode,
    check: { expected54Cents: expected, differenceCents: (grids["54"] ?? 0) - expected },
    filed: done ? { id: done.id, filedOn: done.filed_on, dueCents: Number(done.due_cents) } : null,
    doubts,
  };
}

// ---------------------------------------------------------------- filing

export interface FiledReturn {
  id: string;
  from: string;
  to: string;
  filedOn: string;
  dueCents: number;
  entryId: string | null;
  note: string | null;
}

async function accountId(scope: CompanyScope, code: string): Promise<string> {
  const a = (await scope.selectFrom("ledger_accounts").select(["id", "archived_at"]).where("code", "=", code).execute())[0];
  if (!a || a.archived_at != null) throw new InputError(`Account ${code} is missing. Add it under Accounts first.`);
  return a.id;
}

/**
 * Keeps what was filed in Intervat and settles the VAT accounts in one entry on the last day of the period: what 451 and 411 moved in
 * the period goes to 450 (to pay) or 412 (to recover). A period is filed once, and only when it is over; there is no way to unfile
 * it, so file when the return is final (a mistake found later is a correction in the next return, as with Intervat itself).
 */
export async function fileVatReturn(
  scope: CompanyScope,
  input: PeriodInput & { filedOn?: unknown; note?: unknown },
  by: { userId: string },
  now = Date.now(),
): Promise<FiledReturn> {
  if (!isIsoDate(input.filedOn)) throw new InputError("Choose the day you filed the return in Intervat.", "filedOn");
  const ret = await vatReturn(scope, input);
  if (ret.filed) throw new InputError("That period is filed already.");
  if (ret.period.to > new Date(now).toISOString().slice(0, 10)) throw new InputError("That period is not over yet.");
  const out = (ret.grids["54"] ?? 0) - (ret.grids["64"] ?? 0); // VAT owed on sales, net of credit notes issued: what 451 moved
  const inn = (ret.grids["59"] ?? 0) - (ret.grids["63"] ?? 0); // VAT deducted, net: what 411 moved
  const due = out - inn;
  let entryId: string | null = null;
  if (out !== 0 || inn !== 0) {
    const journal = (
      await scope.selectFrom("ledger_journals").select(["id", "archived_at"]).where("kind", "=", "misc").orderBy("code").execute()
    ).find((j) => j.archived_at == null);
    if (!journal) throw new InputError("There is no miscellaneous journal. Set up the books first.");
    const lines: { accountId: string; debitCents: number; creditCents: number }[] = [];
    const vatOut = await accountId(scope, "451");
    const vatIn = await accountId(scope, "411");
    if (out > 0) lines.push({ accountId: vatOut, debitCents: out, creditCents: 0 });
    if (out < 0) lines.push({ accountId: vatOut, debitCents: 0, creditCents: -out });
    if (inn > 0) lines.push({ accountId: vatIn, debitCents: 0, creditCents: inn });
    if (inn < 0) lines.push({ accountId: vatIn, debitCents: -inn, creditCents: 0 });
    if (due > 0) lines.push({ accountId: await accountId(scope, "450"), debitCents: 0, creditCents: due });
    if (due < 0) lines.push({ accountId: await accountId(scope, "412"), debitCents: -due, creditCents: 0 });
    const draft = await createDraft(
      scope,
      { journalId: journal.id, date: ret.period.to, description: `VAT return ${ret.period.from} to ${ret.period.to}`, lines },
      by,
      now,
      { source: "vat-return", sourceId: `${ret.period.from}:${ret.period.to}` },
    );
    entryId = (await postEntry(scope, draft.id, by, now)).id;
  }
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) || null : null;
  const id = randomUUID();
  await scope
    .insertInto("ledger_vat_returns", {
      id,
      period_from: ret.period.from,
      period_to: ret.period.to,
      grids: JSON.stringify(ret.grids),
      due_cents: due,
      entry_id: entryId,
      filed_on: input.filedOn,
      note,
      created_by: by.userId,
      created_at: now,
    })
    .execute();
  return { id, from: ret.period.from, to: ret.period.to, filedOn: input.filedOn, dueCents: due, entryId, note };
}

export async function listVatReturns(scope: CompanyScope): Promise<FiledReturn[]> {
  const rows = await scope.selectFrom("ledger_vat_returns").selectAll().orderBy("period_from", "desc").limit(100).execute();
  return rows.map((r) => ({
    id: r.id,
    from: r.period_from,
    to: r.period_to,
    filedOn: r.filed_on,
    dueCents: Number(r.due_cents),
    entryId: r.entry_id,
    note: r.note,
  }));
}

// ---------------------------------------------------------------- the Intervat file

export interface Declarant {
  vatNumber?: unknown;
  name?: unknown;
  street?: unknown;
  postCode?: unknown;
  city?: unknown;
  email?: unknown;
  phone?: unknown;
}
const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (cents: number) => (cents / 100).toFixed(2);

/** The ten digits of a Belgian VAT number, from "BE 0123.456.789" or "0123456789". */
export function vatDigits(x: unknown): string {
  const t = typeof x === "string" ? x.replace(/^\s*BE/i, "").replace(/\D/g, "") : "";
  if (t.length === 9) return `0${t}`;
  if (t.length !== 10) throw new InputError("Type the business's VAT number: BE and ten digits.", "vatNumber");
  return t;
}
const text = (x: unknown, field: string, max = 100): string => {
  const t = typeof x === "string" ? x.trim().slice(0, max) : "";
  if (!t) throw new InputError("Fill in this field.", field);
  return t;
};

/**
 * A file for Intervat's upload of a periodic VAT return, in ISO-8859-1 bytes. It follows the structure vendors publish
 * (VATConsignment, Declarant, Period, Data with an Amount per grid). We could not read the official schema: upload it to Intervat, which checks
 * the file before anything is sent and says what is wrong; if it refuses, type the grids from the table instead.
 */
export function intervatFile(ret: VatReturn, declarant: Declarant): Uint8Array {
  const vat = vatDigits(declarant.vatNumber);
  const amounts = GRID_ORDER.filter((grid) => grid in ret.grids)
    .map((grid) => `      <ns2:Amount GridNumber="${grid}">${money(ret.grids[grid]!)}</ns2:Amount>`)
    .join("\n");
  const per =
    ret.period.kind === "month" ? `<ns2:Month>${ret.period.number}</ns2:Month>` : `<ns2:Quarter>${ret.period.number}</ns2:Quarter>`;
  const xml = `<?xml version="1.0" encoding="ISO-8859-1"?>
<ns2:VATConsignment xmlns="http://www.minfin.fgov.be/InputCommon" xmlns:ns2="http://www.minfin.fgov.be/VATConsignment" VATDeclarationsNbr="1">
  <ns2:VATDeclaration SequenceNumber="1" DeclarantReference="${esc(`${ret.period.from}-${ret.period.to}`)}">
    <ns2:Declarant>
      <VATNumber>${vat}</VATNumber>
      <Name>${esc(text(declarant.name, "name"))}</Name>
      <Street>${esc(text(declarant.street, "street"))}</Street>
      <PostCode>${esc(text(declarant.postCode, "postCode", 10))}</PostCode>
      <City>${esc(text(declarant.city, "city"))}</City>
      <CountryCode>BE</CountryCode>
      <EmailAddress>${esc(text(declarant.email, "email"))}</EmailAddress>
      <Phone>${esc(text(declarant.phone, "phone", 30))}</Phone>
    </ns2:Declarant>
    <ns2:Period>
      ${per}
      <ns2:Year>${ret.period.year}</ns2:Year>
    </ns2:Period>
    <ns2:Data>
${amounts}
    </ns2:Data>
    <ns2:ClientListingNihil>NO</ns2:ClientListingNihil>
    <ns2:Ask Restitution="NO" Payment="NO"/>
  </ns2:VATDeclaration>
</ns2:VATConsignment>
`;
  return Buffer.from(xml, "latin1");
}
