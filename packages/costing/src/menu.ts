/**
 * Menu item maths: food cost %, margin and the price that meets a target.
 * Prices are net (without VAT) unless the name says gross.
 */

export interface MenuFigures {
  foodCostPercent: number | null;
  marginCents: number | null;
  /** Net price that would hit the target food cost, or null without a valid target. */
  suggestedNetCents: number | null;
  suggestedGrossCents: number | null;
  /** True when the net price is at or above the suggestion (half a cent of slack). */
  meetsTarget: boolean | null;
}

export function menuFigures(input: {
  costCents: number;
  netPriceCents: number;
  targetPercent: number | null;
  vatPercent: number;
}): MenuFigures {
  const { costCents: cost, netPriceCents: net, targetPercent: target, vatPercent: vat } = input;
  const validTarget = target != null && target > 0 && target < 100;
  const suggestedNetCents = cost && validTarget ? cost / (target / 100) : null;
  return {
    foodCostPercent: cost && net ? (cost / net) * 100 : null,
    marginCents: cost && net ? net - cost : null,
    suggestedNetCents,
    suggestedGrossCents: suggestedNetCents == null ? null : suggestedNetCents * (1 + vat / 100),
    meetsTarget: suggestedNetCents == null || !net ? null : !(net < suggestedNetCents - 0.5),
  };
}

/** Gross price from a net price, rounded to whole cents. */
export function grossFromNet(netCents: number, vatPercent: number): number {
  return Math.round(netCents * (1 + vatPercent / 100));
}

/**
 * Net price from a gross (menu) price. Kept to a hundredth of a cent, like the
 * current app, so a gross price typed in round-trips exactly.
 */
export function netFromGross(grossCents: number, vatPercent: number): number {
  return Math.round((grossCents / (1 + vatPercent / 100)) * 100) / 100;
}

/** VAT codes a Belgian registered till sends: A 21%, B 12%, C 6%, D 0%, X outside VAT. */
export type VatCode = "A" | "B" | "C" | "D" | "X";
const BE_VAT_CODES: Record<number, VatCode> = { 21: "A", 12: "B", 6: "C", 0: "D" };

/**
 * The VAT code a till needs for a price. A code set by hand wins (X can't be told from a
 * percentage). Otherwise Belgian rates map to their code; null when the country has no codes
 * or the percentage isn't a Belgian rate, so a screen can ask instead of guessing.
 */
export function vatCode(country: string, vatPercent: number, chosen?: VatCode | null): VatCode | null {
  if (chosen) return chosen;
  if (country !== "BE") return null;
  return BE_VAT_CODES[vatPercent] ?? null;
}
