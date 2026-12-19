import { convertQty, convertVia, isUnit, UNITS, type Unit } from "./units.ts";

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
  /** What the ingredient weighs, when known: lets a line in spoons or pieces be costed from a pack in kilos. */
  gramsPerMl?: number | null;
  gramsPerPiece?: number | null;
}

export type CostProblem =
  | "no_price"
  | "unknown_unit"
  | "units_differ"
  | "no_quantity"
  | "recipe_missing"
  | "recipe_uses_itself"
  | "no_servings"
  /** A recipe used by weight or volume that doesn't say how much it makes. */
  | "no_yield";

export type CostResult = { cents: number; problem?: undefined } | { cents: null; problem: CostProblem };

/** A price of 0 is a price (water, a free garnish); only a missing or invalid one means "not priced". */
function hasPrice(pack: Pack): boolean {
  return typeof pack.priceCents === "number" && Number.isFinite(pack.priceCents) && pack.priceCents >= 0;
}

/** Price per kg, per litre or per piece, in cents. Null when the pack is incomplete. */
export function unitPrice(pack: Pack): { cents: number; per: "kg" | "l" | "each" } | null {
  if (!hasPrice(pack) || !pack.packQty || !isUnit(pack.packUnit)) return null;
  const u = UNITS[pack.packUnit];
  const perBase = pack.priceCents / (pack.packQty * u.factor);
  return u.kind === "count" ? { cents: perBase, per: "each" } : { cents: perBase * 1000, per: u.kind === "weight" ? "kg" : "l" };
}

/** Cost of `qty` `unit` taken from `pack`. */
export function packCost(qty: number, unit: Unit | string, pack: Pack): CostResult {
  if (!qty || !hasPrice(pack) || !pack.packQty || !isUnit(pack.packUnit)) return { cents: null, problem: "no_price" };
  if (!isUnit(unit)) return { cents: null, problem: "unknown_unit" };
  const a = UNITS[unit];
  const b = UNITS[pack.packUnit];
  if (a.kind === b.kind) return { cents: ((qty * a.factor) / (pack.packQty * b.factor)) * pack.priceCents };
  // Another kind of unit than the pack's: through the ingredient's own weight, when the price list has it.
  const inPackUnit = convertVia(qty, unit, pack.packUnit, pack);
  if (inPackUnit == null) return { cents: null, problem: "units_differ" };
  return { cents: (inPackUnit / pack.packQty) * pack.priceCents };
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
  | {
      kind: "recipe";
      recipeId: string;
      /** How many servings of it. Not used when `amount` is given. */
      servings: number;
      /** Part of what the recipe makes instead: "200 ml of the stock". Needs the recipe's `yield`. */
      amount?: { qty: number; unit: Unit | string } | null;
    };

export interface Recipe {
  id: string;
  servings: number;
  /** How much the whole recipe makes, by weight, volume or pieces ("2.5 l"). Optional. */
  yield?: { qty: number; unit: Unit | string } | null;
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

/**
 * How many servings of the recipe a line takes. A line by servings says so itself; a line by amount is
 * that share of what the recipe makes: 200 ml of a recipe that makes 2.5 l in 10 servings is 0.8 servings.
 */
export function subServings(
  book: Pick<PriceBook, "recipe">,
  line: Extract<RecipeLine, { kind: "recipe" }>,
): { servings: number; problem?: undefined } | { servings: null; problem: "recipe_missing" | "no_yield" | "units_differ" } {
  if (!line.amount) return { servings: line.servings };
  const sub = line.recipeId ? book.recipe(line.recipeId) : null;
  if (!sub) return { servings: null, problem: "recipe_missing" };
  if (!sub.yield || !(sub.yield.qty > 0)) return { servings: null, problem: "no_yield" };
  const inYieldUnit = convertQty(line.amount.qty, line.amount.unit, sub.yield.unit);
  if (inYieldUnit == null) return { servings: null, problem: "units_differ" };
  return { servings: (inYieldUnit / sub.yield.qty) * sub.servings };
}

/**
 * How many whole servings an amount of what a recipe makes still is: 1.7 kg of a recipe that makes 2 kg in 8
 * servings (250 g each) is 6 servings, with 200 g over. Always rounded down, never up: a part of a serving is not
 * one to sell. Null when the recipe does not say how much it makes in a unit like that. The exact amount stays
 * with the caller, to show beside it.
 */
export function wholeServings(
  amount: { qty: number; unit: string },
  recipe: { servings: number; yield?: { qty: number; unit: string } | null } | null | undefined,
): number | null {
  if (!recipe?.yield || !(recipe.yield.qty > 0) || !(recipe.servings > 0)) return null;
  const inYieldUnit = convertQty(amount.qty, amount.unit, recipe.yield.unit);
  if (inYieldUnit == null) return null;
  // Amounts are kept to 4 decimals: 1.9999999 servings from rounding is 2, never 1.
  return Math.max(0, Math.floor((inYieldUnit / recipe.yield.qty) * recipe.servings + 1e-6));
}

/** True for a line that takes nothing (no servings and no amount): left out of totals. */
export const emptySubLine = (line: Extract<RecipeLine, { kind: "recipe" }>) => (line.amount ? !line.amount.qty : !line.servings);

/** A recipe used as a line of another: `servings` servings of it, or an amount of what it makes. */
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
  if (line.amount) {
    // A share of the whole batch: no need for the recipe to have servings at all.
    if (!sub.yield || !(sub.yield.qty > 0)) return { cents: null, problem: "no_yield", incomplete: true };
    const inYieldUnit = convertQty(line.amount.qty, line.amount.unit, sub.yield.unit);
    if (inYieldUnit == null) return { cents: null, problem: "units_differ", incomplete: true };
    return { cents: (t.totalCents * inYieldUnit) / sub.yield.qty, incomplete: t.incompleteLines > 0 };
  }
  if (t.perServingCents == null) return { cents: null, problem: "no_servings", incomplete: true };
  return { cents: t.perServingCents * line.servings, incomplete: t.incompleteLines > 0 };
}

export function recipeTotals(book: PriceBook, recipe: Recipe, opts: CostOptions = {}, path: string[] = []): RecipeTotals {
  let totalCents = 0;
  let incompleteLines = 0;
  const here = [...path, recipe.id];
  for (const line of recipe.lines) {
    if (line.kind === "recipe") {
      if (emptySubLine(line)) continue;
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
