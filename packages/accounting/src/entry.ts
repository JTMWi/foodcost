import { InputError } from "@foodcost/db";
import { isVatCode } from "./vat.ts";

/** One amount is at most this many cents (EUR 10 billion), far above anything a restaurant books. */
export const CENTS_MAX = 1_000_000_000_000;
export const LINES_MAX = 200;
export const DESCRIPTION_MAX = 300;

export interface LineInput {
  accountId: string;
  debitCents?: number;
  creditCents?: number;
  description?: string | null;
  vatCode?: string | null;
  siteId?: string | null;
}
export interface CleanLine {
  accountId: string;
  debitCents: number;
  creditCents: number;
  description: string | null;
  vatCode: string | null;
  siteId: string | null;
}

const whole = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= CENTS_MAX;

/**
 * The lines of an entry, checked one by one: each is a debit or a credit of whole cents, never both and never nothing.
 * Whether the lines balance is `unbalance`'s question: a draft may be saved before it does.
 */
export function cleanLines(input: unknown): CleanLine[] {
  if (!Array.isArray(input) || input.length === 0) throw new InputError("Add at least one line.", "lines");
  if (input.length > LINES_MAX) throw new InputError(`An entry has at most ${LINES_MAX} lines.`, "lines");
  return input.map((raw, i) => {
    const n = i + 1;
    const l = (raw ?? {}) as Record<string, unknown>;
    if (typeof l.accountId !== "string" || !l.accountId) throw new InputError(`Line ${n}: choose an account.`, "lines");
    const debit = l.debitCents ?? 0;
    const credit = l.creditCents ?? 0;
    if (!whole(debit) || !whole(credit)) throw new InputError(`Line ${n}: amounts are whole cents, not below 0.`, "lines");
    if ((debit as number) > 0 && (credit as number) > 0)
      throw new InputError(`Line ${n}: a line is a debit or a credit, not both.`, "lines");
    if (debit === 0 && credit === 0) throw new InputError(`Line ${n}: enter an amount.`, "lines");
    const text = typeof l.description === "string" ? l.description.trim() : "";
    if (text.length > DESCRIPTION_MAX) throw new InputError(`Line ${n}: keep the words under ${DESCRIPTION_MAX} characters.`, "lines");
    if (l.vatCode != null && l.vatCode !== "" && !isVatCode(l.vatCode))
      throw new InputError(`Line ${n}: that VAT code does not exist.`, "lines");
    return {
      accountId: l.accountId,
      debitCents: debit as number,
      creditCents: credit as number,
      description: text || null,
      vatCode: l.vatCode ? String(l.vatCode) : null,
      siteId: typeof l.siteId === "string" && l.siteId ? l.siteId : null,
    };
  });
}

/** Debits less credits: 0 when the entry balances. */
export const unbalance = (lines: readonly { debitCents: number; creditCents: number }[]): number =>
  lines.reduce((sum, l) => sum + l.debitCents - l.creditCents, 0);

/** The lines that take an entry back: every debit becomes a credit of the same amount and the other way round. */
export const reversed = <T extends { debitCents: number; creditCents: number }>(lines: readonly T[]): T[] =>
  lines.map((l) => ({ ...l, debitCents: l.creditCents, creditCents: l.debitCents }));

/** An entry's reference, as printed in journals and exports: journal, year and the number with leading zeros. */
export const entryRef = (journalCode: string, yearStart: string, number: number | null): string =>
  number == null ? `${journalCode} draft` : `${journalCode}/${yearStart.slice(0, 4)}/${String(number).padStart(4, "0")}`;
