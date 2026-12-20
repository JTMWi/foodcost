/**
 * What one scan of a barcode stands for, in the unit the item is counted in: the pack the code is on (`packQty` of `packUnit`).
 * Only the plain cases are worked out here (the same unit, grams and kilograms, millilitres and litres); anything else is null and
 * the scan then only picks the item, as it always did.
 */
const TO_BASE: Record<string, { base: string; factor: number }> = {
  g: { base: "g", factor: 1 },
  kg: { base: "g", factor: 1000 },
  ml: { base: "ml", factor: 1 },
  l: { base: "ml", factor: 1000 },
};

export function scanAmount(packQty: number | null | undefined, packUnit: string | null | undefined, itemUnit: string): number | null {
  if (!packQty || !packUnit || !(packQty > 0)) return null;
  if (packUnit === itemUnit) return packQty;
  const from = TO_BASE[packUnit];
  const to = TO_BASE[itemUnit];
  if (!from || !to || from.base !== to.base) return null;
  return Math.round(((packQty * from.factor) / to.factor) * 10_000) / 10_000;
}
