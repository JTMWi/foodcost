import { recipeTotals, type Allergen } from "@foodcost/costing";
import type { CompanyScope } from "@foodcost/db";
import { loadPriceBook } from "./pricebook.ts";
import { recipeLabels } from "./labels.ts";

/**
 * What the meal plan needs to know about recipes, in one read of the price book: the cost of one serving (only with `withCosts`) and the allergens of one
 * serving. A recipe that is gone is left out. `notChecked` is true while any ingredient in it has not been checked for allergens, so a day is never
 * called free of anything by this.
 */
export interface RecipeFacts {
  id: string;
  name: string;
  /** Cents per serving (a float until shown); null when it cannot be worked out. Absent unless asked for. */
  perServingCents?: number | null;
  /** Some line could not be costed, so the cost is too low. Absent unless asked for. */
  incomplete?: boolean;
  contains: Allergen[];
  mayContain: Allergen[];
  notChecked: boolean;
}

export async function recipeFacts(scope: CompanyScope, ids: string[], opts: { withCosts: boolean }): Promise<Map<string, RecipeFacts>> {
  const out = new Map<string, RecipeFacts>();
  const wanted = [...new Set(ids)];
  if (!wanted.length) return out;
  const book = await loadPriceBook(scope);
  for (const id of wanted) {
    const recipe = book.recipe(id);
    if (!recipe) continue;
    const labels = recipeLabels(book, id);
    const facts: RecipeFacts = {
      id,
      name: book.name(id),
      contains: labels.allergens.contains,
      mayContain: labels.allergens.mayContain,
      notChecked: labels.allergens.notChecked.length > 0,
    };
    if (opts.withCosts) {
      const t = recipeTotals(book, recipe);
      facts.perServingCents = t.perServingCents;
      facts.incomplete = t.incompleteLines > 0;
    }
    out.set(id, facts);
  }
  return out;
}
