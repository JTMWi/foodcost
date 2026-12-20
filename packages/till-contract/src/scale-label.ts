/**
 * Labels printed by a label scale (ADR 0041): an EAN-13 that starts with 2 and holds the product and its weight in grams, as
 * `2 <product digits> <weight digits> <check digit>`. The product part (everything before the weight) is the key a product's
 * barcode is saved under. Only the weight form is read; a label with the price inside is not.
 */
export interface ScaleLabelFormat {
  /** Digits of the weight in grams at the end of the code, before the check digit. */
  valueDigits: 4 | 5;
}

export interface ScaleLabel {
  /** The product part of the code, the same for every weight of that product. */
  key: string;
  grams: number;
}

export const SCALE_VALUE_DIGITS = [4, 5] as const;

/** The check digit of the first twelve digits of an EAN-13. */
function checkDigit(body12: string): number {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(body12[i]) * (i % 2 ? 3 : 1);
  return (10 - (s % 10)) % 10;
}

/** Reads a label code, or null when it is not one (wrong length, not starting with 2, wrong check digit, no weight). */
export function readScaleLabel(code: string, format: ScaleLabelFormat): ScaleLabel | null {
  if (!/^2\d{12}$/.test(code)) return null;
  if (checkDigit(code) !== Number(code[12])) return null;
  const cut = 12 - format.valueDigits;
  const grams = Number(code.slice(cut, 12));
  if (!(grams > 0)) return null;
  return { key: code.slice(0, cut), grams };
}
