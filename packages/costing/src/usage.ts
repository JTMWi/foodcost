import { emptySubLine, subServings, yieldShare, type PriceBook, type RecipeLine } from "./cost.ts";

/** An amount of one ingredient (or group) as bought: yield already added back. */
export interface IngredientAmount {
  ref: string;
  qty: number;
  unit: string;
}

export type UsageProblem = "recipe_missing" | "recipe_uses_itself" | "no_servings" | "no_yield" | "units_differ";

/**
 * Says which recipes are kept in stock ready-made: the ref their stock goes by, or null. Servings of
 * such a recipe come off that stock, not off the ingredients it was made from (those came off when it was made).
 */
export type Held = (recipeId: string) => string | null;

/**
 * What using `servings` servings of a recipe takes from stock: the recipe's own stock when it is
 * kept ready-made (and says how much it makes), otherwise the ingredients it is made from.
 */
export function recipeAmounts(
  book: PriceBook,
  recipeId: string,
  servings: number,
  path: string[] = [],
  held?: Held,
): { amounts: IngredientAmount[]; problems: { recipeId: string; problem: UsageProblem }[] } {
  const ref = held?.(recipeId);
  const recipe = ref ? book.recipe(recipeId) : null;
  if (ref && recipe?.yield && recipe.yield.qty > 0 && recipe.servings > 0)
    return { amounts: [{ ref, qty: (servings / recipe.servings) * recipe.yield.qty, unit: recipe.yield.unit }], problems: [] };
  return ingredientAmounts(book, recipeId, servings, path, held);
}

/**
 * What making `servings` servings of a recipe takes from stock: every
 * ingredient line, also through the recipes it contains, scaled to the
 * servings and divided by the line's yield (peeled carrots come from more
 * unpeeled ones). A recipe inside it that is kept in stock ready-made (`held`) comes off that
 * stock instead. Pure: nothing is looked up apart from the book.
 */
export function ingredientAmounts(
  book: PriceBook,
  recipeId: string,
  servings: number,
  path: string[] = [],
  held?: Held,
): { amounts: IngredientAmount[]; problems: { recipeId: string; problem: UsageProblem }[] } {
  const amounts: IngredientAmount[] = [];
  const problems: { recipeId: string; problem: UsageProblem }[] = [];
  const recipe = book.recipe(recipeId);
  if (!recipe) return { amounts, problems: [{ recipeId, problem: "recipe_missing" }] };
  if (path.includes(recipeId)) return { amounts, problems: [{ recipeId, problem: "recipe_uses_itself" }] };
  if (!(recipe.servings > 0)) return { amounts, problems: [{ recipeId, problem: "no_servings" }] };
  const scale = servings / recipe.servings;
  const here = [...path, recipeId];
  for (const line of recipe.lines as RecipeLine[]) {
    if (line.kind === "recipe") {
      if (emptySubLine(line)) continue;
      const taken = subServings(book, line);
      if (taken.problem) {
        problems.push({ recipeId: line.recipeId, problem: taken.problem });
        continue;
      }
      const sub = recipeAmounts(book, line.recipeId, taken.servings * scale, here, held);
      amounts.push(...sub.amounts);
      problems.push(...sub.problems);
    } else if (line.ref.trim() && line.qty) {
      amounts.push({ ref: line.ref, qty: (line.qty * scale) / yieldShare(line.yieldPercent), unit: line.unit });
    }
  }
  return { amounts, problems };
}
