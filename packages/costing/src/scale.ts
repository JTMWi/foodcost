import { isUnit, UNITS } from "./units.ts";

/**
 * Scaling a recipe for one batch without changing it. Costing is linear in the amounts, so every amount
 * and every cost simply gets multiplied by the same factor, sub-recipe lines included (their servings or
 * amount grow with it); cost per serving stays what it was.
 */

/** The factor for making `servings` of a recipe that makes `base` servings; null when either is not a positive number. */
export function scaleFactor(base: number, servings: number): number | null {
  return base > 0 && servings > 0 && Number.isFinite(base) && Number.isFinite(servings) ? servings / base : null;
}

export interface ScaledAmount {
  /** The amount to show: tidied for the kitchen. The cost is always worked out from the exact factor, never from this. */
  qty: number;
  /** True when a whole thing had to be rounded to a quarter (2.67 eggs shown as 2.75), so the screen says so. */
  roughPieces: boolean;
}

const roundTo = (n: number, step: number) => Math.round(n / step) * step;

/** Weighed and measured amounts keep three significant figures (333.33 g is 333 g, 0.0333 kg stays 0.0333 kg). */
function significant(n: number, digits: number): number {
  if (n === 0) return 0;
  return Number(n.toPrecision(digits));
}

/**
 * `qty` of `unit` multiplied by `factor`. Pieces (and servings of a sub-recipe) are whole or a quarter: nobody
 * cuts 0.333 of an egg. Anything else is kept to three significant figures.
 */
export function scaleAmount(qty: number, unit: string, factor: number): ScaledAmount {
  const exact = qty * factor;
  const counted = unit === "serving" || (isUnit(unit) && UNITS[unit].kind === "count");
  if (!counted) return { qty: significant(exact, 3), roughPieces: false };
  const whole = Math.abs(exact - Math.round(exact)) < 0.005;
  if (whole) return { qty: Math.round(exact), roughPieces: false };
  const quarter = roundTo(exact, 0.25);
  return { qty: quarter, roughPieces: Math.abs(quarter - exact) > 0.005 };
}
