import type { CompanyScope } from "@foodcost/db";
import { recipeTotals, unitPrice, type AllergenInfo, type Nutrition } from "@foodcost/costing";
import { allergenInfoOf } from "./catalog.ts";
import { loadPriceBook } from "./pricebook.ts";

export interface IngredientListItem {
  id: string;
  name: string;
  category: string | null;
  groupId: string | null;
  /** "supply": counted in stock, never offered in recipes. */
  kind: "food" | "supply";
  /** Shown to everyone, cooks included: null means not checked yet. */
  allergens: AllergenInfo | null;
  /** Who saved the allergen list, when and from where (ADR 0028); null while nobody did, or for a list saved before this was recorded. */
  allergenCheck: { byUserId: string | null; at: number | null; source: string | null; recheckAt: number | null } | null;
  /** Someone said "contains none" for an ingredient nobody checked, and it waits for a person who may confirm (ADR 0028). */
  proposal: { byUserId: string | null; at: number } | null;
  nutrition: Nutrition | null;
  /** Price fields are left out for roles that may not see prices. */
  vendorId?: string | null;
  vendorName?: string | null;
  sku?: string | null;
  pack?: { priceCents: number | null; qty: number | null; unit: string | null };
  unitPrice?: { cents: number; per: "kg" | "l" | "each" } | null;
}

export async function listIngredients(scope: CompanyScope, opts: { withPrices: boolean }): Promise<IngredientListItem[]> {
  // What the kitchen makes itself and keeps in stock (kind "prep") is not on the price list: it is listed with the stock.
  const rows = (
    await scope
      .selectFrom("ingredients")
      .selectAll()
      .where("archived_at", "is", null)
      .where("kind", "!=", "prep")
      .orderBy("name_key")
      .execute()
  ).map((r) => ({ ...r, kind: r.kind as "food" | "supply" }));
  const vendorNames = new Map(
    opts.withPrices ? (await scope.selectFrom("vendors").select(["id", "name"]).execute()).map((v) => [v.id, v.name]) : [],
  );
  return rows.map((r) => {
    const base: IngredientListItem = {
      id: r.id,
      name: r.name,
      category: r.category,
      groupId: r.group_id,
      kind: r.kind,
      allergens: allergenInfoOf(r),
      allergenCheck:
        r.allergens == null
          ? null
          : { byUserId: r.allergens_by, at: r.allergens_at, source: r.allergens_source, recheckAt: r.allergens_recheck_at },
      proposal:
        r.allergens == null && r.allergens_proposed_at != null ? { byUserId: r.allergens_proposed_by, at: r.allergens_proposed_at } : null,
      nutrition: r.nutrition ? JSON.parse(r.nutrition) : null,
    };
    if (!opts.withPrices) return base;
    const pack = { priceCents: r.pack_price_cents, qty: r.pack_qty, unit: r.pack_unit };
    return {
      ...base,
      vendorId: r.vendor_id,
      vendorName: r.vendor_id ? (vendorNames.get(r.vendor_id) ?? null) : null,
      sku: r.sku,
      pack,
      unitPrice:
        r.pack_price_cents != null && r.pack_qty != null && r.pack_unit
          ? unitPrice({ priceCents: r.pack_price_cents, packQty: r.pack_qty, packUnit: r.pack_unit })
          : null,
    };
  });
}

export interface RecipeListItem {
  id: string;
  name: string;
  servings: number;
  /** How much the whole recipe makes, when it says: another recipe can then use part of it by amount. */
  yield: { qty: number; unit: string } | null;
  /** The main photo's image id, if any. */
  photo: string | null;
  perServingCents?: number | null;
  incompleteLines?: number;
}

export async function listRecipes(scope: CompanyScope, opts: { withCosts: boolean }): Promise<RecipeListItem[]> {
  const rows = (
    await scope
      .selectFrom("recipes")
      .select(["id", "name", "servings", "photos", "yield_qty", "yield_unit"])
      .where("archived_at", "is", null)
      .orderBy("name")
      .execute()
  ).map(({ photos, yield_qty, yield_unit, ...r }) => ({
    ...r,
    yield: yield_qty != null && yield_unit ? { qty: yield_qty, unit: yield_unit } : null,
    photo: photos ? ((JSON.parse(photos) as string[])[0] ?? null) : null,
  }));
  if (!opts.withCosts) return rows;
  const book = await loadPriceBook(scope);
  return rows.map((r) => {
    const t = recipeTotals(book, book.recipe(r.id)!);
    return { ...r, perServingCents: t.perServingCents, incompleteLines: t.incompleteLines };
  });
}
