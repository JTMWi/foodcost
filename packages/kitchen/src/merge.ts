import { updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { readAddons } from "./addons.ts";
import { InputError } from "./errors.ts";

/** What merging one ingredient into another would move. Counts only: no prices. */
export interface MergePreview {
  keep: { id: string; name: string };
  remove: { id: string; name: string };
  recipeLines: number;
  recipes: number;
  dishParts: number;
  addons: number;
  stockItems: number;
  barcodes: number;
  invoiceWordings: number;
  packs: number;
  orderLines: number;
  /** True when the ingredient to remove is the usual one of a group that the other one joins or already is in. */
  groupDefault: boolean;
  /** Stock places the two ingredients both track; the merge is refused while there are any. */
  stockClashes: string[];
}

interface Rows {
  keep: { id: string; name: string; kind: string; group_id: string | null; archived_at: number | null };
  remove: { id: string; name: string; kind: string; group_id: string | null; archived_at: number | null };
}

async function load(scope: CompanyScope, keepId: unknown, removeId: unknown): Promise<Rows> {
  if (typeof keepId !== "string" || typeof removeId !== "string" || !keepId || !removeId)
    throw new InputError("Pick the ingredient to keep and the one to merge into it.", "keepId");
  if (keepId === removeId) throw new InputError("Pick two different ingredients.", "removeId");
  const rows = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "kind", "group_id", "archived_at"])
    .where("id", "in", [keepId, removeId])
    .execute();
  const keep = rows.find((r) => r.id === keepId);
  const remove = rows.find((r) => r.id === removeId);
  if (!keep || !remove) throw new InputError("One of these ingredients no longer exists.", "keepId");
  if (keep.archived_at != null || remove.archived_at != null)
    throw new InputError("An archived ingredient can't be merged. Bring it back first.", "keepId");
  if (keep.kind === "prep" || remove.kind === "prep")
    throw new InputError("An ingredient that stands for a made recipe can't be merged. It follows its recipe.", "keepId");
  if (keep.kind !== remove.kind) throw new InputError("Food and supplies can't be merged into each other.", "removeId");
  return { keep, remove };
}

/** What a merge would do, without doing it. Reads only. */
export async function mergePreview(scope: CompanyScope, keepId: unknown, removeId: unknown): Promise<MergePreview> {
  const { keep, remove } = await load(scope, keepId, removeId);
  const count = async (
    table: "recipe_lines" | "menu_item_components" | "barcodes" | "invoice_matches" | "ingredient_packs" | "purchase_order_lines",
  ) => (await scope.selectFrom(table).select("id").where("ingredient_id", "=", remove.id).execute()).length;
  const lines = await scope.selectFrom("recipe_lines").select("recipe_id").where("ingredient_id", "=", remove.id).execute();
  const dishes = await scope.selectFrom("menu_items").select("addons").where("addons", "is not", null).execute();
  const items = await scope
    .selectFrom("stock_items")
    .innerJoin("sites", "sites.id", "stock_items.site_id")
    .select(["stock_items.ingredient_id", "stock_items.site_id", "sites.name as site"])
    .where("stock_items.ingredient_id", "in", [keep.id, remove.id])
    .execute();
  const keptSites = new Set(items.filter((i) => i.ingredient_id === keep.id).map((i) => i.site_id));
  const mine = items.filter((i) => i.ingredient_id === remove.id);
  const groups = await scope.selectFrom("ingredient_groups").select(["id"]).where("default_ingredient_id", "=", remove.id).execute();
  return {
    keep: { id: keep.id, name: keep.name },
    remove: { id: remove.id, name: remove.name },
    recipeLines: lines.length,
    recipes: new Set(lines.map((l) => l.recipe_id)).size,
    dishParts: await count("menu_item_components"),
    addons: dishes.filter((d) => readAddons(d.addons).some((a) => a.ingredientId === remove.id)).length,
    stockItems: mine.length,
    barcodes: await count("barcodes"),
    invoiceWordings: await count("invoice_matches"),
    packs: await count("ingredient_packs"),
    orderLines: await count("purchase_order_lines"),
    groupDefault: groups.length > 0,
    stockClashes: mine.filter((i) => keptSites.has(i.site_id)).map((i) => i.site),
  };
}

/**
 * Merges one ingredient into another that is the same thing written twice: every recipe line, dish part, add-on, stock item, barcode,
 * invoice wording, extra pack size and order line that named the first now names the second, and the first is archived (its name and
 * price history stay, so older figures still read). One undoable save: every row goes through `updateRow`. Stock counts and movements
 * stay as they were (their events name the stock item, which moves with its ingredient). Refused while both are tracked at one site,
 * because two counts of one thing cannot be told apart afterwards.
 */
export async function mergeIngredients(scope: CompanyScope, ctx: ChangeContext, input: { keepId: unknown; removeId: unknown }) {
  const { keep, remove } = await load(scope, input.keepId, input.removeId);
  const preview = await mergePreview(scope, keep.id, remove.id);
  if (preview.stockClashes.length)
    throw new InputError(
      `Both are counted at ${preview.stockClashes.join(", ")}. Stop counting one of them there first, then merge.`,
      "removeId",
      {
        key: "Both are counted at {{sites}}. Stop counting one of them there first, then merge.",
        values: { sites: preview.stockClashes.join(", ") },
      },
    );
  const label = `Merge ${remove.name} into ${keep.name}`;
  const moveAll = async (
    table:
      | "recipe_lines"
      | "menu_item_components"
      | "barcodes"
      | "invoice_matches"
      | "ingredient_packs"
      | "purchase_order_lines"
      | "stock_items",
  ) => {
    const rows = await scope.selectFrom(table).select("id").where("ingredient_id", "=", remove.id).execute();
    for (const r of rows) await updateRow(scope, ctx, table, r.id, { ingredient_id: keep.id }, label);
  };
  for (const t of [
    "recipe_lines",
    "menu_item_components",
    "barcodes",
    "invoice_matches",
    "ingredient_packs",
    "purchase_order_lines",
    "stock_items",
  ] as const)
    await moveAll(t);

  // Add-ons keep their ingredient inside the dish's JSON.
  const dishes = await scope.selectFrom("menu_items").select(["id", "addons"]).where("addons", "is not", null).execute();
  for (const d of dishes) {
    if (!readAddons(d.addons).some((a) => a.ingredientId === remove.id)) continue;
    const list = JSON.parse(d.addons!) as Array<Record<string, unknown>>;
    for (const a of list) if (a.ingredientId === remove.id) a.ingredientId = keep.id;
    await updateRow(scope, ctx, "menu_items", d.id, { addons: JSON.stringify(list) }, label);
  }

  // A group's usual ingredient, and the group itself when the kept one has none.
  const patch: { group_id?: string } = {};
  if (remove.group_id && !keep.group_id) patch.group_id = remove.group_id;
  const groupOfKeep = keep.group_id ?? remove.group_id;
  const defaults = await scope.selectFrom("ingredient_groups").select("id").where("default_ingredient_id", "=", remove.id).execute();
  for (const g of defaults)
    await updateRow(scope, ctx, "ingredient_groups", g.id, { default_ingredient_id: g.id === groupOfKeep ? keep.id : null }, label);
  const now = ctx.now ?? Date.now();
  await updateRow(scope, ctx, "ingredients", remove.id, { archived_at: now, group_id: null }, label);
  if (patch.group_id) await updateRow(scope, ctx, "ingredients", keep.id, patch, label);
  return preview;
}
