/*
 * VAT codes on a line of the books. The letters are the ones a Belgian till sends (A 21%, B 12%, C 6%, D 0%, X outside
 * VAT), so a till's sale and an invoice's line speak the same words. The percentages are dated data, never a number in
 * a rule: the rates in restaurants were announced to change and then did not (2026), and a business may be asked to use
 * new ones from a date. The list below holds the rates as found on 16 December 2026 from advisers' pages, not from the
 * law text: the accountant confirms them before the first return (`doubt`).
 */
export const VAT_CODES = ["A", "B", "C", "D", "X"] as const;
export type VatCode = (typeof VAT_CODES)[number];
export const isVatCode = (x: unknown): x is VatCode => typeof x === "string" && (VAT_CODES as readonly string[]).includes(x);

export interface VatRate {
  code: VatCode;
  percent: number;
  /** The first day this percentage holds. */
  from: string;
  /** What was found and where it is doubtful. */
  doubt: string;
}

export const VAT_RATES: readonly VatRate[] = [
  { code: "A", percent: 21, from: "1996-01-01", doubt: "Standard rate; start date is a placeholder before any data of ours." },
  { code: "B", percent: 12, from: "1996-01-01", doubt: "Intermediate rate; meals eaten in a restaurant. Start date is a placeholder." },
  { code: "C", percent: 6, from: "1996-01-01", doubt: "Reduced rate; takeaway food. Start date is a placeholder." },
  { code: "D", percent: 0, from: "1996-01-01", doubt: "Zero rate." },
  { code: "X", percent: 0, from: "1996-01-01", doubt: "Outside VAT: no VAT is charged and none is reclaimed." },
];

/** The percentage of a code on a day, or null when the code did not exist yet. A later start date wins. */
export function vatPercent(code: string, date: string, rates: readonly VatRate[] = VAT_RATES): number | null {
  let best: VatRate | null = null;
  for (const r of rates) if (r.code === code && r.from <= date && (!best || r.from > best.from)) best = r;
  return best ? best.percent : null;
}

/** The VAT inside a gross amount, in whole cents, rounded half up. */
export function vatInside(grossCents: number, percent: number): number {
  return Math.round((grossCents * percent) / (100 + percent));
}

/** The VAT on top of a net amount, in whole cents, rounded half up. */
export function vatOn(netCents: number, percent: number): number {
  return Math.round((netCents * percent) / 100);
}
