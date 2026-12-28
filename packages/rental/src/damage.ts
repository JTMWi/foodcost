import { InputError, type CompanyScope } from "@foodcost/db";
import { addBlock, removeBlock } from "./check.ts";

/*
 * Damage notes (ADR 0044, phase 3): what is wrong with how many of an item, what it will cost, and whether the item is held back from
 * booking until it is fixed. Holding it back is a block (the same one an item's page makes by hand), so the availability check needs
 * nothing new; marking the damage fixed takes the block away. Cost is money: only whoever may see booking money gets it.
 */
export const HOLD_YEARS = 10;

export interface DamageInput {
  assetId?: unknown;
  bookingId?: unknown;
  qty?: unknown;
  description?: unknown;
  costCents?: unknown;
  hold?: unknown;
}
export interface Damage {
  id: string;
  assetId: string;
  assetName: string;
  bookingId: string | null;
  qty: number;
  description: string;
  found: number;
  fixed: number | null;
  held: boolean;
  costCents?: number | null;
}

export async function addDamage(scope: CompanyScope, input: DamageInput, by: { userId: string | null }, now = Date.now()): Promise<string> {
  if (typeof input.assetId !== "string" || !input.assetId) throw new InputError("Choose the item.", "assetId");
  const asset = await scope
    .selectFrom("rental_assets")
    .select(["id", "name", "quantity"])
    .where("id", "=", input.assetId)
    .executeTakeFirst();
  if (!asset) throw new InputError("That item is gone.", "assetId");
  let bookingId: string | null = null;
  if (input.bookingId !== undefined && input.bookingId !== null) {
    if (typeof input.bookingId !== "string") throw new InputError("That booking is not valid.", "bookingId");
    const b = await scope.selectFrom("rental_bookings").select("id").where("id", "=", input.bookingId).executeTakeFirst();
    if (!b) throw new InputError("That booking is gone.", "bookingId");
    bookingId = b.id;
  }
  const qty = input.qty === undefined ? 1 : input.qty;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > Number(asset.quantity))
    throw new InputError(`Choose how many are damaged, from 1 to ${Number(asset.quantity)}.`, "qty");
  if (typeof input.description !== "string" || !input.description.trim()) throw new InputError("Say what is wrong.", "description");
  const description = input.description.trim();
  if (description.length > 500) throw new InputError("Keep it to 500 characters or fewer.", "description");
  let cost: number | null = null;
  if (input.costCents !== undefined && input.costCents !== null) {
    if (typeof input.costCents !== "number" || !Number.isInteger(input.costCents) || input.costCents < 0 || input.costCents > 1_000_000_000)
      throw new InputError("Give the cost in whole cents.", "costCents");
    cost = input.costCents;
  }
  const id = crypto.randomUUID();
  let blockId: string | null = null;
  if (input.hold === true) {
    blockId = await addBlock(
      scope,
      asset.id,
      { from: now, to: now + HOLD_YEARS * 365 * 86_400_000, qty, reason: `Damaged: ${description}`.slice(0, 200) },
      by,
      now,
    );
  }
  await scope
    .insertInto("rental_damage", {
      id,
      asset_id: asset.id,
      booking_id: bookingId,
      qty,
      description,
      cost_cents: cost,
      block_id: blockId,
      found_at: now,
      fixed_at: null,
      created_by: by.userId,
    })
    .execute();
  return id;
}

export async function listDamage(scope: CompanyScope, opts: { open?: boolean; bookingId?: string; withCost: boolean }): Promise<Damage[]> {
  let q = scope
    .selectFrom("rental_damage")
    .innerJoin("rental_assets", "rental_assets.id", "rental_damage.asset_id")
    .select([
      "rental_damage.id as id",
      "rental_damage.asset_id as asset_id",
      "rental_assets.name as name",
      "rental_damage.booking_id as booking_id",
      "rental_damage.qty as qty",
      "rental_damage.description as description",
      "rental_damage.cost_cents as cost",
      "rental_damage.block_id as block_id",
      "rental_damage.found_at as found_at",
      "rental_damage.fixed_at as fixed_at",
    ]);
  if (opts.open) q = q.where("rental_damage.fixed_at", "is", null);
  if (opts.bookingId) q = q.where("rental_damage.booking_id", "=", opts.bookingId);
  const rows = await q.orderBy("rental_damage.found_at", "desc").limit(500).execute();
  return rows.map((r) => ({
    id: r.id,
    assetId: r.asset_id,
    assetName: r.name,
    bookingId: r.booking_id,
    qty: Number(r.qty),
    description: r.description,
    found: Number(r.found_at),
    fixed: r.fixed_at === null ? null : Number(r.fixed_at),
    held: r.block_id !== null && r.fixed_at === null,
    ...(opts.withCost ? { costCents: r.cost === null ? null : Number(r.cost) } : {}),
  }));
}

/** The item is repaired or replaced: the damage is closed and the block that held it back is taken away. */
export async function markFixed(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const d = await scope.selectFrom("rental_damage").select(["id", "block_id", "fixed_at"]).where("id", "=", id).executeTakeFirst();
  if (!d) throw new InputError("That damage note is gone.");
  if (d.fixed_at !== null) return;
  if (d.block_id) {
    const b = await scope.selectFrom("rental_blocks").select("id").where("id", "=", d.block_id).executeTakeFirst();
    if (b) await removeBlock(scope, d.block_id);
  }
  await scope.updateTable("rental_damage").set({ fixed_at: now }).where("id", "=", id).execute();
}

export async function openDamageCount(scope: CompanyScope): Promise<number> {
  const n = await scope
    .selectFrom("rental_damage")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("fixed_at", "is", null)
    .executeTakeFirst();
  return Number(n?.n ?? 0);
}
