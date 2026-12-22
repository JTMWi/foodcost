/**
 * What a quote adds up to. Pure, in whole cents. VAT is worked out once per rate on the sum of the lines of that rate, never line by
 * line, so the total does not drift by a cent and an invoice made from the quote shows the same numbers (ADR 0038).
 * A `private` quote carries VAT in its prices (the customer pays what the line says); a `business` quote carries it on top.
 */
export interface PricedLine {
  qty: number;
  unitCents: number;
  vatPercent: number;
}
export interface RateTotal {
  vatPercent: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
}
export interface Totals {
  /** The amount of each line as the customer reads it (with VAT in a private quote, without in a business quote). */
  lineCents: number[];
  byRate: RateTotal[];
  netCents: number;
  vatCents: number;
  totalCents: number;
}

/** Whole cents, halves away from zero. */
export const roundCents = (x: number): number => (x < 0 ? -Math.round(-x) : Math.round(x));

export function totalsOf(lines: readonly PricedLine[], includesVat: boolean): Totals {
  const lineCents = lines.map((l) => roundCents(l.qty * l.unitCents));
  const sums = new Map<number, number>();
  lines.forEach((l, i) => sums.set(l.vatPercent, (sums.get(l.vatPercent) ?? 0) + lineCents[i]!));
  const byRate: RateTotal[] = [...sums.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([vatPercent, sum]) => {
      if (includesVat) {
        const netCents = roundCents(sum / (1 + vatPercent / 100));
        return { vatPercent, netCents, vatCents: sum - netCents, grossCents: sum };
      }
      const vatCents = roundCents((sum * vatPercent) / 100);
      return { vatPercent, netCents: sum, vatCents, grossCents: sum + vatCents };
    });
  return {
    lineCents,
    byRate,
    netCents: byRate.reduce((a, r) => a + r.netCents, 0),
    vatCents: byRate.reduce((a, r) => a + r.vatCents, 0),
    totalCents: byRate.reduce((a, r) => a + r.grossCents, 0),
  };
}

/** The share asked in advance, in whole cents: a percentage of the total, or a fixed amount that never goes over the total. */
export const depositOf = (totalCents: number, percent: number | null, amountCents: number | null = null): number =>
  amountCents ? Math.min(amountCents, Math.max(totalCents, 0)) : percent ? roundCents((totalCents * percent) / 100) : 0;
