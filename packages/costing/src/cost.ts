import { isUnit, UNITS, type Unit } from "./units.ts";

/**
 * Costing rules. Pure functions: no database, no framework, no rounding.
 * Money is in cents, as floating point while calculating; round only when
 * showing or storing a result. Ported from legacy/public/cost-calc.js and
 * checked against recorded results (test/worlds.test.ts).
 */

/** What a supplier sells: a pack of `packQty` `packUnit` for `priceCents`. */
export interface Pack {
  priceCents: number;
  packQty: number;
  packUnit: Unit | string;
}

export type CostProblem =
  "no_price" | "unknown_unit" | "units_differ" | "no_quantity" | "recipe_missing" | "recipe_uses_itself" | "no_servings";

export type CostResult = { cents: number; problem?: undefined } | { cents: null; problem: CostProblem };

/** Price per kg, per litre or per piece, in cents. Null when the pack is incomplete. */
export function unitPrice(pack: Pack): { cents: number; per: "kg" | "l" | "each" } | null {
  if (!pack.priceCents || !pack.packQty || !isUnit(pack.packUnit)) return null;
  const u = UNITS[pack.packUnit];
  const perBase = pack.priceCents / (pack.packQty * u.factor);
  return u.kind === "count" ? { cents: perBase, per: "each" } : { cents: perBase * 1000, per: u.kind === "weight" ? "kg" : "l" };
}

/** Cost of `qty` `unit` taken from `pack`. */
export function packCost(qty: number, unit: Unit | string, pack: Pack): CostResult {
  if (!qty || !pack.priceCents || !pack.packQty || !isUnit(pack.packUnit)) return { cents: null, problem: "no_price" };
  if (!isUnit(unit)) return { cents: null, problem: "unknown_unit" };
  const a = UNITS[unit];
  const b = UNITS[pack.packUnit];
  if (a.kind !== b.kind) return { cents: null, problem: "units_differ" };
  return { cents: ((qty * a.factor) / (pack.packQty * b.factor)) * pack.priceCents };
}

/**
 * Yield: the share of what is bought that can be used (peeled, trimmed,
 * cooked). Lines give the amount used; the cost is that divided by the
 * yield. Missing, zero or above 100 % means 100 %.
 */
export function yieldShare(yieldPercent: number | null | undefined): number {
  return yieldPercent != null && yieldPercent > 0 && yieldPercent <= 100 ? yieldPercent / 100 : 1;
}

export type RecipeLine =
  | {
      kind: "ingredient";
      /** An ingredient id, or a group id (costed with the group's default ingredient). */
      ref: string;
      qty: number;
      unit: Unit | string;
      yieldPercent?: number | null;
      /** A price saved on the line itself, used when the price list has none. */
      fallback?: Pack | null;
    }
  | { kind: "recipe"; recipeId: string; servings: number };

export interface Recipe {
  id: string;
  servings: number;
  lines: RecipeLine[];
}

/** Where prices and other recipes come from. */
export interface PriceBook {
  /** The pack for an ingredient id, or for a group id via its default ingredient. */
  pack(ref: string): Pack | null;
  recipe(id: string): Recipe | null;
}

export interface CostOptions {
  /** Use a line's saved price when the price list has none (screens editing a recipe). */
  useFallback?: boolean;
}

export function ingredientLineCost(book: PriceBook, line: Extract<RecipeLine, { kind: "ingredient" }>, opts: CostOptions = {}): CostResult {
  if (!line.ref.trim() || !line.qty) return { cents: null, problem: "no_quantity" };
  const pack = book.pack(line.ref) ?? (opts.useFallback && line.fallback ? line.fallback : null);
  if (!pack) return { cents: null, problem: "no_price" };
  const r = packCost(line.qty, line.unit, pack);
  return r.cents == null ? r : { cents: r.cents / yieldShare(line.yieldPercent) };
}

export interface RecipeTotals {
  /** Sum of the lines that could be costed. */
  totalCents: number;
  /** Lines that could not be costed (or include sub-recipe lines that could not). */
  incompleteLines: number;
  perServingCents: number | null;
}

/** A recipe used as a line of another: `servings` servings of it. */
export function subRecipeCost(
  book: PriceBook,
  line: Extract<RecipeLine, { kind: "recipe" }>,
  opts: CostOptions,
  path: string[],
): CostResult & { incomplete: boolean } {
  const sub = line.recipeId ? book.recipe(line.recipeId) : null;
  if (!sub) return { cents: null, problem: "recipe_missing", incomplete: true };
  if (path.includes(line.recipeId)) return { cents: null, problem: "recipe_uses_itself", incomplete: true };
  const t = recipeTotals(book, sub, opts, path);
  if (t.perServingCents == null) return { cents: null, problem: "no_servings", incomplete: true };
  return { cents: t.perServingCents * line.servings, incomplete: t.incompleteLines > 0 };
}

export function recipeTotals(book: PriceBook, recipe: Recipe, opts: CostOptions = {}, path: string[] = []): RecipeTotals {
  let totalCents = 0;
  let incompleteLines = 0;
  const here = [...path, recipe.id];
  for (const line of recipe.lines) {
    if (line.kind === "recipe") {
      if (!line.servings) continue;
      const r = subRecipeCost(book, line, opts, here);
      if (r.cents == null) incompleteLines++;
      else {
        totalCents += r.cents;
        if (r.incomplete) incompleteLines++;
      }
      continue;
    }
    if (!line.qty) continue;
    const r = ingredientLineCost(book, line, opts);
    if (r.cents == null) incompleteLines++;
    else totalCents += r.cents;
  }
  return { totalCents, incompleteLines, perServingCents: recipe.servings > 0 ? totalCents / recipe.servings : null };
}

/** Every ingredient ref a recipe uses, also through the recipes it contains. */
export function ingredientRefs(book: PriceBook, recipe: Recipe, path: string[] = []): string[] {
  const here = [...path, recipe.id];
  const out: string[] = [];
  for (const line of recipe.lines) {
    if (line.kind === "recipe") {
      const sub = book.recipe(line.recipeId);
      if (sub && !here.includes(sub.id)) out.push(...ingredientRefs(book, sub, here));
    } else if (line.ref.trim()) out.push(line.ref);
  }
  return out;
}

/** Would putting recipe `recipeId` into recipe `intoId` make a loop? */
export function wouldLoop(book: PriceBook, intoId: string, recipeId: string, seen: Set<string> = new Set()): boolean {
  if (!recipeId) return false;
  if (recipeId === intoId) return true;
  if (seen.has(recipeId)) return false;
  seen.add(recipeId);
  const sub = book.recipe(recipeId);
  return !!sub && sub.lines.some((l) => l.kind === "recipe" && wouldLoop(book, intoId, l.recipeId, seen));
}
