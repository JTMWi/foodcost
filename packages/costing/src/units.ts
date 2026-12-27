/** Units a recipe line or a pack can be measured in, with their size in g, ml or pieces. */
export const UNITS = {
  g: { kind: "weight", factor: 1 },
  kg: { kind: "weight", factor: 1000 },
  oz: { kind: "weight", factor: 28.3495 },
  lb: { kind: "weight", factor: 453.592 },
  ml: { kind: "volume", factor: 1 },
  cl: { kind: "volume", factor: 10 },
  dl: { kind: "volume", factor: 100 },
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

/**
 * What one thing weighs, so amounts can cross between weight, volume and pieces:
 * grams per millilitre (flour about 0.53, water 1, oil about 0.92) and grams per piece (an egg about 60).
 */
export interface Bridge {
  gramsPerMl?: number | null;
  gramsPerPiece?: number | null;
}

function grams(qty: number, unit: Unit, bridge: Bridge): number | null {
  const u = UNITS[unit];
  if (u.kind === "weight") return qty * u.factor;
  if (u.kind === "volume") return bridge.gramsPerMl && bridge.gramsPerMl > 0 ? qty * u.factor * bridge.gramsPerMl : null;
  return bridge.gramsPerPiece && bridge.gramsPerPiece > 0 ? qty * bridge.gramsPerPiece : null;
}

/**
 * `qty` `from` expressed in `to`. Units of one kind convert as in `convertQty`. Units of different kinds
 * (2 tbsp of something bought by the kilo, 3 onions bought by the kilo) convert through the thing's own
 * weight when the bridge has it; null when it doesn't.
 */
export function convertVia(qty: number, from: string, to: string, bridge?: Bridge | null): number | null {
  const direct = convertQty(qty, from, to);
  if (direct != null || !bridge || !isUnit(from) || !isUnit(to)) return direct;
  const g = grams(qty, from, bridge);
  const one = grams(1, to, bridge);
  return g != null && one != null && one > 0 ? g / one : null;
}
