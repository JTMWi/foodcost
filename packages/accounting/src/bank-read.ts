import { isIsoDate } from "./dates.ts";

/*
 * Reading a bank statement file (ADR 0035, phase 4; John's A6: file import only, no bank connection). Three formats: CAMT.053
 * (the ISO 20022 XML statement most banks give), CODA (the Belgian fixed-width file) and a CSV export. Each reader is pure: bytes
 * in, lines out, nothing saved. A reader never guesses an amount or a date: a line it cannot read is listed in `skipped`
 * with the reason, so a person sees what did not come in. The CODA and CAMT layouts follow the published formats but were
 * checked here only against hand-made samples, not against a real bank file.
 */
export interface StatementLine {
  /** Own account the line belongs to, when the file says so (IBAN, no spaces). */
  iban: string | null;
  date: string;
  /** In cents; positive = money in, negative = money out. */
  amountCents: number;
  counterparty: string | null;
  counterpartyIban: string | null;
  /** Free text and structured reference, as the payer wrote it. */
  message: string | null;
}
export interface Statement {
  format: "camt" | "coda" | "csv";
  lines: StatementLine[];
  skipped: { row: number; reason: string }[];
}

export const MAX_LINES = 20_000;
export const MAX_BYTES = 12 * 1024 * 1024;

const clean = (x: string | null | undefined, max = 300): string | null => {
  const t = (x ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
export const ibanOf = (x: string | null | undefined): string | null => {
  const t = (x ?? "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(t) ? t : null;
};
const decode = (x: string): string =>
  x
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&amp;/g, "&");

/** "123.45" or "1.234,56" or "-12,5" to cents; null when it is not a plain money amount. */
export function centsOf(text: string): number | null {
  let t = text.replace(/[\s€]|EUR/gi, "");
  if (!t) return null;
  const neg = /^-|\)$|^\(/.test(t) || /-$/.test(t);
  t = t.replace(/[-+()]/g, "");
  const comma = t.lastIndexOf(","),
    dot = t.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) t = comma > dot ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (comma >= 0) t = /,\d{1,2}$/.test(t) ? t.replace(",", ".") : t.replace(/,/g, "");
  else if (dot >= 0 && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return Number.isSafeInteger(cents) ? (neg ? -cents : cents) : null;
}

function text(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // A bank file in an older code page shows up as replacement marks: read it as Latin-1 instead.
  return utf8.includes("�") ? new TextDecoder("latin1").decode(bytes) : utf8.replace(/^﻿/, "");
}

/** Which format a file is, from its first bytes; null when it is none of the three. */
export function sniffStatement(bytes: Uint8Array): Statement["format"] | null {
  const head = text(bytes.subarray(0, 4096));
  if (/<Document[\s>]|<BkToCstmrStmt|urn:iso:std:iso:20022:tech:xsd:camt\.05/.test(head)) return "camt";
  if (/^0{5}\d{6}/.test(head) && /\n?1\d/.test(head)) return "coda";
  if (/[;,\t]/.test(head.split(/\r?\n/)[0] ?? "")) return "csv";
  return null;
}

// ---------------------------------------------------------------- CAMT.053

const tag = (block: string, name: string): string | null => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(block);
  return m ? m[1]! : null;
};
const tagsOf = (block: string, name: string): string[] =>
  [...block.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g"))].map((m) => m[1]!);
const plain = (x: string | null): string | null => (x == null ? null : clean(decode(x.replace(/<[^>]*>/g, " "))));

export function readCamt(bytes: Uint8Array): Statement {
  const xml = text(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("That file declares its own entities, which is not accepted.");
  const lines: StatementLine[] = [];
  const skipped: Statement["skipped"] = [];
  let row = 0;
  for (const stmt of tagsOf(xml, "Stmt")) {
    const own = ibanOf(plain(tag(tag(stmt, "Acct") ?? "", "IBAN")));
    for (const entry of tagsOf(stmt, "Ntry")) {
      row += 1;
      if (lines.length >= MAX_LINES) {
        skipped.push({ row, reason: "Too many lines in one file." });
        break;
      }
      const status = plain(tag(entry, "Sts"));
      if (status && !/^(BOOK|BOOKED)$/i.test(status)) {
        skipped.push({ row, reason: "Not booked by the bank yet." });
        continue;
      }
      const amtM = /<Amt(?:\s[^>]*)?>([\d.]+)<\/Amt>/.exec(entry);
      const ccy = /<Amt[^>]*Ccy="([A-Z]{3})"/.exec(entry)?.[1];
      const cents = amtM ? centsOf(amtM[1]!) : null;
      const sign = plain(tag(entry, "CdtDbtInd"));
      const day =
        plain(tag(tag(entry, "BookgDt") ?? "", "Dt") ?? tag(tag(entry, "BookgDt") ?? "", "DtTm")?.slice(0, 10) ?? null) ??
        plain(tag(tag(entry, "ValDt") ?? "", "Dt"));
      if (cents == null || cents <= 0 || (sign !== "CRDT" && sign !== "DBIT")) {
        skipped.push({ row, reason: "The amount could not be read." });
        continue;
      }
      if (ccy && ccy !== "EUR") {
        skipped.push({ row, reason: `Paid in ${ccy}; only euro lines are read.` });
        continue;
      }
      if (!isIsoDate(day)) {
        skipped.push({ row, reason: "The date could not be read." });
        continue;
      }
      const credit = sign === "CRDT";
      const details = tag(entry, "NtryDtls") ?? entry;
      const parties = tag(details, "RltdPties") ?? "";
      // The other side: the debtor of money coming in, the creditor of money going out.
      const who = credit ? tag(parties, "Dbtr") : tag(parties, "Cdtr");
      const acct = credit ? tag(parties, "DbtrAcct") : tag(parties, "CdtrAcct");
      const free = tagsOf(details, "Ustrd").map(plain).filter(Boolean);
      const structured = tagsOf(details, "Ref").map(plain).filter(Boolean);
      const message = clean([...structured.slice(0, 1), ...free].join(" "), 500);
      lines.push({
        iban: own,
        date: day,
        amountCents: credit ? cents : -cents,
        counterparty: plain(tag(who ?? "", "Nm")) ?? plain(tag(parties, "Nm")),
        counterpartyIban: ibanOf(plain(tag(acct ?? "", "IBAN"))),
        message,
      });
    }
  }
  if (!lines.length && !skipped.length) skipped.push({ row: 0, reason: "No statement lines were found in that file." });
  return { format: "camt", lines, skipped };
}

// ---------------------------------------------------------------- CODA

const codaDate = (ddmmyy: string): string | null => {
  if (!/^\d{6}$/.test(ddmmyy)) return null;
  const iso = `20${ddmmyy.slice(4, 6)}-${ddmmyy.slice(2, 4)}-${ddmmyy.slice(0, 2)}`;
  return isIsoDate(iso) ? iso : null;
};
/** "+++123/4567/89012+++" style structured message from 12 digits. */
const structuredOf = (twelve: string): string => `+++${twelve.slice(0, 3)}/${twelve.slice(3, 7)}/${twelve.slice(7, 12)}+++`;

/** Record layout of the Belgian CODA file: 128 characters a line; the first digit says what the line is. */
export function readCoda(bytes: Uint8Array): Statement {
  const rows = text(bytes)
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const lines: StatementLine[] = [];
  const skipped: Statement["skipped"] = [];
  let own: string | null = null;
  let last: StatementLine | null = null;
  rows.forEach((raw, i) => {
    const r = raw.padEnd(128, " ");
    const kind = r[0];
    if (kind === "1") {
      // Old balance: account structure at 2, the account number at 6 to 42 (an IBAN when the structure says 2).
      const num = r.slice(5, 42).trim();
      own = ibanOf(num.slice(0, 34)) ?? ibanOf(num.replace(/[^A-Z0-9]/gi, "").slice(0, 34));
      last = null;
    } else if (kind === "2" && r[1] === "1") {
      if (lines.length >= MAX_LINES) {
        skipped.push({ row: i + 1, reason: "Too many lines in one file." });
        return;
      }
      const amountText = r.slice(32, 47);
      const date = codaDate(r.slice(115, 121)) ?? codaDate(r.slice(47, 53));
      if (!/^\d{15}$/.test(amountText) || (r[31] !== "0" && r[31] !== "1") || !date) {
        skipped.push({ row: i + 1, reason: "The amount or date could not be read." });
        last = null;
        return;
      }
      const cents = Math.round(Number(amountText) / 10);
      const structured = r[61] === "1" && /^\d{12}/.test(r.slice(62, 74));
      last = {
        iban: own,
        date,
        amountCents: r[31] === "0" ? cents : -cents,
        counterparty: null,
        counterpartyIban: null,
        message: structured ? structuredOf(r.slice(62, 74)) : clean(r.slice(62, 115)),
      };
      lines.push(last);
    } else if (kind === "2" && r[1] === "2" && last) {
      const more = clean(r.slice(10, 63));
      if (more && !structuredLike(last.message)) last.message = clean(`${last.message ?? ""} ${more}`, 500);
    } else if (kind === "2" && r[1] === "3" && last) {
      last.counterpartyIban = ibanOf(r.slice(10, 47).trim().slice(0, 34));
      last.counterparty = clean(r.slice(47, 82));
    } else if (kind === "3" && r[1] === "1" && last) {
      const more = clean(r.slice(40, 113));
      if (more && !structuredLike(last.message)) last.message = clean(`${last.message ?? ""} ${more}`, 500);
    }
  });
  if (!lines.length && !skipped.length) skipped.push({ row: 0, reason: "No movements were found in that CODA file." });
  return { format: "coda", lines, skipped };
}
const structuredLike = (m: string | null): boolean => m != null && /^\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+$/.test(m);

// ---------------------------------------------------------------- CSV

function splitCsv(textIn: string, delim: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const ch = textIn[i]!;
    if (quoted) {
      if (ch === '"') {
        if (textIn[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && textIn[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x.trim())) out.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) out.push(row);
  return out;
}

/** Day-month-year, year-month-day, with / - or . between; null when it is not a real date. */
export function dateOf(t: string): string | null {
  const s = t.trim().slice(0, 10);
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  let iso: string | null = null;
  if (m) iso = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return iso && isIsoDate(iso) ? iso : null;
}

const HEADS = {
  date: [
    "date",
    "datum",
    "boekingsdatum",
    "boekdatum",
    "valutadatum",
    "date comptable",
    "date de comptabilisation",
    "date valeur",
    "bookingdate",
  ],
  amount: ["amount", "bedrag", "montant", "bedrag (eur)", "amount (eur)"],
  credit: ["credit", "krediet", "crédit"],
  debit: ["debit", "debet", "débit"],
  counterparty: [
    "counterparty",
    "name",
    "naam",
    "naam tegenpartij",
    "tegenpartij",
    "naam van de tegenpartij",
    "nom de la contrepartie",
    "contrepartie",
    "beneficiary",
  ],
  counterpartyIban: [
    "counterparty iban",
    "iban tegenpartij",
    "rekening tegenpartij",
    "tegenrekening",
    "compte de la contrepartie",
    "iban contrepartie",
    "counterparty account",
  ],
  message: [
    "message",
    "mededeling",
    "omschrijving",
    "communication",
    "description",
    "details",
    "libellé",
    "communicatie",
    "vrije mededeling",
    "gestructureerde mededeling",
  ],
  iban: ["iban", "rekening", "account", "own account", "compte", "rekeningnummer"],
};
const find = (head: string[], names: string[]): number => head.findIndex((h) => names.includes(h.trim().toLowerCase().replace(/^﻿/, "")));

export function readCsv(bytes: Uint8Array): Statement {
  const t = text(bytes);
  const first = t.split(/\r?\n/)[0] ?? "";
  const delim = [";", "\t", ","].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows = splitCsv(t, delim);
  const skipped: Statement["skipped"] = [];
  const head = rows[0] ?? [];
  const at = {
    date: find(head, HEADS.date),
    amount: find(head, HEADS.amount),
    credit: find(head, HEADS.credit),
    debit: find(head, HEADS.debit),
    who: find(head, HEADS.counterparty),
    whoIban: find(head, HEADS.counterpartyIban),
    msg: find(head, HEADS.message),
    iban: find(head, HEADS.iban),
  };
  if (at.date < 0 || (at.amount < 0 && at.credit < 0 && at.debit < 0)) {
    throw new Error("The first row must name a date column and an amount column (Date and Amount, or Datum and Bedrag).");
  }
  const lines: StatementLine[] = [];
  rows.slice(1).forEach((c, i) => {
    const row = i + 2;
    if (lines.length >= MAX_LINES) {
      if (lines.length === MAX_LINES) skipped.push({ row, reason: "Too many lines in one file." });
      return;
    }
    const date = dateOf(c[at.date] ?? "");
    const cents =
      at.amount >= 0 ? centsOf(c[at.amount] ?? "") : (centsOf(c[at.credit] ?? "0") ?? 0) - Math.abs(centsOf(c[at.debit] ?? "0") ?? 0);
    if (!date || cents == null || cents === 0) {
      skipped.push({ row, reason: !date ? "The date could not be read." : "The amount could not be read." });
      return;
    }
    lines.push({
      iban: at.iban >= 0 ? ibanOf(c[at.iban]) : null,
      date,
      amountCents: cents,
      counterparty: at.who >= 0 ? clean(c[at.who]) : null,
      counterpartyIban: at.whoIban >= 0 ? ibanOf(c[at.whoIban]) : null,
      message: at.msg >= 0 ? clean(c[at.msg], 500) : null,
    });
  });
  if (!lines.length && !skipped.length) skipped.push({ row: 0, reason: "No lines were found in that file." });
  return { format: "csv", lines, skipped };
}

/** Reads a statement in whichever of the three formats it is. */
export function readStatement(bytes: Uint8Array): Statement {
  if (bytes.length > MAX_BYTES) throw new Error("That file is too large (12 MB at most).");
  const format = sniffStatement(bytes);
  if (format === "camt") return readCamt(bytes);
  if (format === "coda") return readCoda(bytes);
  if (format === "csv") return readCsv(bytes);
  throw new Error("That is not a bank statement we can read. Use a CODA file, a CAMT.053 file or a CSV export.");
}

/** For the wage journal reader, which reads files the same way. */
export { splitCsv, text as readText, find as findColumn };
