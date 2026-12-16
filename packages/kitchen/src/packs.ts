import { convertQty, isUnit } from "@foodcost/costing";
import { createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Other pack sizes of an ingredient (ADR 0030): flour per 1 kg, 5 kg or 10 kg. The pack on the ingredient itself is the first pack and
 * the one that prices recipes; these are for ordering only, so their prices stay out of the price history. Each is a row of its own,
 * saved and undone like a barcode.
 */
export interface ExtraPackView {
  id: string;
  ingredientId: string;
  qty: number;
  unit: string;
  /** Only when the caller may see prices. */
  priceCents?: number | null;
}
export interface ExtraPackInput {
  ingredientId?: unknown;
  qty?: unknown;
  unit?: unknown;
  priceCents?: unknown;
}

const MAX_PACKS = 12;

export async function listPacks(
  scope: CompanyScope,
  opts: { ingredientId?: string | null; withPrices?: boolean } = {},
): Promise<ExtraPackView[]> {
  let q = scope.selectFrom("ingredient_packs").selectAll();
  if (opts.ingredientId) q = q.where("ingredient_id", "=", opts.ingredientId);
  const rows = await q.orderBy("ingredient_id").orderBy("qty").orderBy("id").execute();
  return rows.map((r) => ({
    id: r.id,
    ingredientId: r.ingredient_id,
    qty: r.qty,
    unit: r.unit,
    ...(opts.withPrices ? { priceCents: r.price_cents } : {}),
  }));
}

function clean(input: ExtraPackInput, first: { pack_qty: number | null; pack_unit: string | null }) {
  const qty = Number(input.qty);
  if (!(qty > 0 && qty < 1_000_000)) throw new InputError("Enter how much is in the pack, more than 0.", "qty");
  const unit = typeof input.unit === "string" ? input.unit : "";
  if (!isUnit(unit)) throw new InputError("Choose a unit from the list.", "unit");
  // The packs of one ingredient are weighed, measured or counted the same way, so ordering can compare them.
  if (first.pack_qty && first.pack_unit && convertQty(1, unit, first.pack_unit) == null)
    throw new InputError(`Use a unit that measures the same as the first pack (${first.pack_unit}).`, "unit", {
      key: "Use a unit that measures the same as the first pack ({{pack_unit}}).",
      values: { pack_unit: first.pack_unit },
    });
  const price = input.priceCents == null || input.priceCents === "" ? null : Number(input.priceCents);
  if (price != null && (!Number.isInteger(price) || price < 0 || price > 100_000_000))
    throw new InputError("Enter a price of 0 or more.", "priceCents");
  return { qty, unit, price_cents: price };
}

async function ingredientOf(scope: CompanyScope, id: unknown) {
  const ing =
    typeof id === "string"
      ? await scope.selectFrom("ingredients").select(["id", "name", "pack_qty", "pack_unit"]).where("id", "=", id).executeTakeFirst()
      : undefined;
  if (!ing) throw new InputError("Choose an ingredient.", "ingredientId");
  return ing;
}

/** Another pack size, or a changed price for one that is listed (the same size twice keeps one). */
export async function addPack(scope: CompanyScope, ctx: ChangeContext, input: ExtraPackInput): Promise<ExtraPackView> {
  const ing = await ingredientOf(scope, input.ingredientId);
  const c = clean(input, ing);
  const mine = await scope.selectFrom("ingredient_packs").selectAll().where("ingredient_id", "=", ing.id).execute();
  const same = mine.find((p) => p.unit === c.unit && p.qty === c.qty);
  if (same) {
    await updateRow(scope, ctx, "ingredient_packs", same.id, { price_cents: c.price_cents }, `Pack of ${ing.name}`);
    return { id: same.id, ingredientId: ing.id, qty: same.qty, unit: same.unit, priceCents: c.price_cents };
  }
  if (ing.pack_qty === c.qty && ing.pack_unit === c.unit) throw new InputError("That is the first pack already.", "qty");
  if (mine.length >= MAX_PACKS)
    throw new InputError(`An ingredient has at most ${MAX_PACKS} other pack sizes.`, "qty", {
      key: "An ingredient has at most {{MAX_PACKS}} other pack sizes.",
      values: { MAX_PACKS },
    });
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "ingredient_packs",
    { id, ingredient_id: ing.id, qty: c.qty, unit: c.unit, price_cents: c.price_cents, created_at: ctx.now ?? Date.now() },
    `Pack of ${ing.name}`,
  );
  return { id, ingredientId: ing.id, qty: c.qty, unit: c.unit, priceCents: c.price_cents };
}

export async function deletePack(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = await scope
    .selectFrom("ingredient_packs")
    .innerJoin("ingredients", "ingredients.id", "ingredient_packs.ingredient_id")
    .select(["ingredients.name"])
    .where("ingredient_packs.id", "=", id)
    .executeTakeFirst();
  if (!row) throw new InputError("That pack size was already removed.");
  await deleteRow(scope, ctx, "ingredient_packs", id, `Pack of ${row.name}`);
}
