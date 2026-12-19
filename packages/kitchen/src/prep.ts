import { createRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError, nameKey } from "./errors.ts";

/**
 * What the kitchen makes itself and keeps in stock (a tub of stock, a tray of brownies): ADR 0016.
 * In stock such a recipe goes by a price-list row of kind "prep", so counting, moving, throwing away
 * and reports work as for anything else. The row is not on the price list, is never bought and never
 * goes into a recipe: recipes use the recipe.
 */

/** A name no other ingredient or group has: the recipe's own, or with "(made here)" behind it. */
async function freeName(scope: CompanyScope, name: string, except?: string | null): Promise<string> {
  const taken = new Set<string>();
  for (const r of await scope.selectFrom("ingredients").select(["id", "name_key"]).execute()) if (r.id !== except) taken.add(r.name_key);
  for (const r of await scope.selectFrom("ingredient_groups").select("name_key").execute()) taken.add(r.name_key);
  const base = name.slice(0, 100);
  const tries = [name, `${base} (made here)`, ...Array.from({ length: 50 }, (_, i) => `${base} (made here ${i + 2})`)];
  return tries.find((n) => !taken.has(nameKey(n)))!;
}

/**
 * The ingredient that stands for a recipe in stock, made the first time it is asked for. The recipe
 * has to say how much it makes: that is the unit its stock is counted and valued in.
 */
export async function prepIngredientFor(
  scope: CompanyScope,
  ctx: ChangeContext,
  recipeId: string,
): Promise<{ ingredientId: string; name: string; yieldUnit: string }> {
  const r = await scope
    .selectFrom("recipes")
    .select(["id", "name", "yield_qty", "yield_unit", "prep_ingredient_id"])
    .where("id", "=", String(recipeId ?? ""))
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!r) throw new InputError("That recipe no longer exists.", "recipeId");
  if (r.yield_qty == null || !r.yield_unit)
    throw new InputError(`${r.name} doesn't say how much it makes. Add that to the recipe first, then keep track of it.`, "recipeId", {
      key: "{{name}} doesn't say how much it makes. Add that to the recipe first, then keep track of it.",
      values: { name: r.name },
    });
  const now = ctx.now ?? Date.now();
  const label = `Stock ${r.name}`;
  const old = r.prep_ingredient_id
    ? await scope.selectFrom("ingredients").select(["id", "name", "archived_at"]).where("id", "=", r.prep_ingredient_id).executeTakeFirst()
    : null;
  if (old) {
    if (old.archived_at != null) await updateRow(scope, ctx, "ingredients", old.id, { archived_at: null, updated_at: now }, label);
    return { ingredientId: old.id, name: old.name, yieldUnit: r.yield_unit };
  }
  const id = crypto.randomUUID();
  const name = await freeName(scope, r.name);
  await createRow(
    scope,
    ctx,
    "ingredients",
    {
      id,
      name,
      name_key: nameKey(name),
      category: null,
      group_id: null,
      vendor_id: null,
      sku: null,
      pack_price_cents: null,
      pack_qty: null,
      pack_unit: null,
      allergens: null,
      may_contain: null,
      diet: null,
      allergens_by: null,
      allergens_at: null,
      allergens_source: null,
      allergens_recheck_at: null,
      allergens_proposed_by: null,
      allergens_proposed_at: null,
      shelf_life_days: null,
      yield_percent: null,
      nutrition: null,
      kind: "prep",
      archived_at: null,
      created_at: now,
      updated_at: now,
    },
    label,
  );
  await updateRow(scope, ctx, "recipes", r.id, { prep_ingredient_id: id }, label);
  return { ingredientId: id, name, yieldUnit: r.yield_unit };
}

/** Keeps the stock row's name in step when its recipe is renamed. */
export async function renamePrep(scope: CompanyScope, ctx: ChangeContext, prepIngredientId: string, recipeName: string, label: string) {
  const ing = await scope.selectFrom("ingredients").select(["id", "name"]).where("id", "=", prepIngredientId).executeTakeFirst();
  if (!ing) return;
  const name = await freeName(scope, recipeName, ing.id);
  if (name !== ing.name) await updateRow(scope, ctx, "ingredients", ing.id, { name, name_key: nameKey(name) }, label);
}

/** The units this recipe's stock is counted in, where it is kept track of now. */
export async function prepStockUnits(scope: CompanyScope, prepIngredientId: string): Promise<string[]> {
  const rows = await scope
    .selectFrom("stock_items")
    .select("unit")
    .where("ingredient_id", "=", prepIngredientId)
    .where("archived_at", "is", null)
    .execute();
  return rows.map((r) => r.unit);
}
