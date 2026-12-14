/**
 * The units the database accepts in a unit column (migration 0051). The costing rules own what a unit means
 * (`UNITS` in `@foodcost/costing`); this list is what the database rules were made from, and a test in
 * `packages/costing` fails when the two differ. A new unit therefore needs a new migration that makes the rules
 * again from the longer list (`unitRules` in `migrations/0051-unit-rules.ts` does it for any list).
 */
export const UNIT_NAMES = ["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "fl oz", "cup", "pt", "qt", "gal", "each"] as const;

/** Every unit column: whether it may be empty, and whether it may say "serving" (a share of a recipe). */
export const UNIT_COLUMNS = [
  { table: "ingredients", column: "pack_unit", serving: false },
  { table: "ingredient_packs", column: "unit", serving: false },
  { table: "recipes", column: "yield_unit", serving: false },
  { table: "recipe_lines", column: "unit", serving: true },
  { table: "menu_item_components", column: "unit", serving: true },
  { table: "stock_items", column: "unit", serving: false },
  { table: "purchase_order_lines", column: "pack_unit", serving: false },
] as const;

/** The values one unit column may hold. Null is always allowed where the column allows it. */
export function unitsAllowed(col: { serving: boolean }): string[] {
  return col.serving ? [...UNIT_NAMES, "serving"] : [...UNIT_NAMES];
}
