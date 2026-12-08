/** Units a recipe line or a pack can be measured in, with their size in g, ml or pieces. */
export const UNITS = {
  g: { kind: "weight", factor: 1 },
  kg: { kind: "weight", factor: 1000 },
  oz: { kind: "weight", factor: 28.3495 },
  lb: { kind: "weight", factor: 453.592 },
  ml: { kind: "volume", factor: 1 },
  l: { kind: "volume", factor: 1000 },
  tsp: { kind: "volume", factor: 4.92892 },
  tbsp: { kind: "volume", factor: 14.7868 },
  "fl oz": { kind: "volume", factor: 29.5735 },
  cup: { kind: "volume", factor: 236.588 },
  pt: { kind: "volume", factor: 473.176 },
  qt: { kind: "volume", factor: 946.353 },
  gal: { kind: "volume", factor: 3785.41 },
  each: { kind: "count", factor: 1 },
} as const;

export type Unit = keyof typeof UNITS;
export type UnitKind = (typeof UNITS)[Unit]["kind"];

export function isUnit(u: unknown): u is Unit {
  return typeof u === "string" && Object.hasOwn(UNITS, u);
}

/** `qty` `from` expressed in `to`, or null when the units measure different things (weight, volume, pieces). */
export function convertQty(qty: number, from: string, to: string): number | null {
  if (!isUnit(from) || !isUnit(to)) return null;
  const a = UNITS[from];
  const b = UNITS[to];
  return a.kind === b.kind ? (qty * a.factor) / b.factor : null;
}
