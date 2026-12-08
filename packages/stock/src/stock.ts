import { businessDate, createRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { isUnit, UNITS } from "@foodcost/costing";
import { cleanName, InputError, nameKey } from "@foodcost/kitchen";

/**
 * Stock per site: locations, the ingredients kept track of, and counts.
 * Setting up locations and items is recorded in the change history (undo);
 * a count is a fact, so it is written to the append-only events table and a
 * mistake is fixed by counting again.
 */

async function siteOf(scope: CompanyScope, siteId?: string | null) {
  const q = scope.selectFrom("sites").select(["id", "name", "time_zone", "business_day_starts_minute"]).where("archived_at", "is", null);
  const site = siteId ? await q.where("id", "=", siteId).executeTakeFirst() : await q.orderBy("created_at").executeTakeFirst();
  if (!site) throw new InputError(siteId ? "That site doesn't exist." : "Add a site first.", "siteId");
  return site;
}

const quantity = (v: unknown, field: string, what = "The amount") => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) throw new InputError(`${what} is a number of 0 or more.`, field);
  return Math.round(n * 10_000) / 10_000;
};

export async function createLocation(scope: CompanyScope, ctx: ChangeContext, input: { name: string; siteId?: string | null }): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  const name = cleanName(input.name);
  const key = nameKey(name);
  const clash = await scope.selectFrom("stock_locations").select("id").where("site_id", "=", site.id).where("name_key", "=", key).executeTakeFirst();
  if (clash) throw new InputError("There is already a location with that name.", "name");
  const existing = await scope.selectFrom("stock_locations").select("id").where("site_id", "=", site.id).execute();
  const id = crypto.randomUUID();
  await createRow(scope, ctx, "stock_locations", {
    id, site_id: site.id, name, name_key: key, position: existing.length, archived_at: null, created_at: ctx.now ?? Date.now(),
  }, `Location ${name}`);
  return id;
}

export async function renameLocation(scope: CompanyScope, ctx: ChangeContext, id: string, input: { name: string }) {
  const loc = await scope.selectFrom("stock_locations").select(["site_id", "name"]).where("id", "=", id).executeTakeFirst();
  if (!loc) throw new InputError("That location no longer exists.");
  const name = cleanName(input.name);
  const key = nameKey(name);
  const clash = await scope.selectFrom("stock_locations").select("id").where("site_id", "=", loc.site_id).where("name_key", "=", key).executeTakeFirst();
  if (clash && clash.id !== id) throw new InputError("There is already a location with that name.", "name");
  await updateRow(scope, ctx, "stock_locations", id, { name, name_key: key }, `Location ${name}`);
}

export interface TrackInput { ingredientId: string; unit: string; minQty?: number | null; step?: number | null; locationIds: string[]; siteId?: string | null }

/** Starts keeping track of an ingredient at a site, in the given locations (starting at 0 until counted). */
export async function trackItem(scope: CompanyScope, ctx: ChangeContext, input: TrackInput): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  const ing = await scope.selectFrom("ingredients").select(["id", "name"]).where("id", "=", input.ingredientId).executeTakeFirst();
  if (!ing) throw new InputError("Choose an ingredient from the price list.", "ingredientId");
  const taken = await scope.selectFrom("stock_items").select("id").where("site_id", "=", site.id).where("ingredient_id", "=", ing.id).executeTakeFirst();
  if (taken) throw new InputError("This ingredient is already kept track of here.", "ingredientId");
  if (!isUnit(input.unit)) throw new InputError("Choose a unit from the list.", "unit");
  const minQty = input.minQty == null ? null : quantity(input.minQty, "minQty", "The minimum");
  const step = input.step == null ? 1 : quantity(input.step, "step", "The step");
  if (step === 0) throw new InputError("The step is more than 0.", "step");
  const locations = [...new Set(input.locationIds ?? [])];
  if (!locations.length) throw new InputError("Choose at least one location.", "locationIds");
  const found = await scope.selectFrom("stock_locations").select("id").where("site_id", "=", site.id).where("id", "in", locations).execute();
  if (found.length !== locations.length) throw new InputError("One of those locations no longer exists.", "locationIds");

  const id = crypto.randomUUID();
  const label = `Stock ${ing.name}`;
  await createRow(scope, ctx, "stock_items", { id, site_id: site.id, ingredient_id: ing.id, unit: input.unit, min_qty: minQty, step, archived_at: null, created_at: ctx.now ?? Date.now() }, label);
  for (const l of locations) {
    await createRow(scope, ctx, "stock_levels", { id: crypto.randomUUID(), stock_item_id: id, location_id: l, qty: 0, counted_at: null, counted_by: null }, label);
  }
  return id;
}

export async function updateItem(scope: CompanyScope, ctx: ChangeContext, id: string, input: { minQty?: number | null; step?: number }) {
  const item = await scope.selectFrom("stock_items").innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.id", "ingredients.name"]).where("stock_items.id", "=", id).executeTakeFirst();
  if (!item) throw new InputError("That item is no longer kept track of.");
  const patch: { min_qty?: number | null; step?: number } = {};
  if ("minQty" in input) patch.min_qty = input.minQty == null ? null : quantity(input.minQty, "minQty", "The minimum");
  if (input.step !== undefined) {
    patch.step = quantity(input.step, "step", "The step");
    if (patch.step === 0) throw new InputError("The step is more than 0.", "step");
  }
  await updateRow(scope, ctx, "stock_items", id, patch, `Stock ${item.name}`);
}

/**
 * Records a count: the quantity now in one location. Adds the location to
 * the item when it wasn't there yet. Returns the new level.
 */
export async function recordCount(
  scope: CompanyScope,
  input: { itemId: string; locationId: string; qty: number; userId: string | null; deviceId?: string | null; at?: number },
) {
  const item = await scope.selectFrom("stock_items").select(["id", "site_id", "unit"]).where("id", "=", input.itemId).where("archived_at", "is", null).executeTakeFirst();
  if (!item) throw new InputError("That item is no longer kept track of.", "itemId");
  const loc = await scope.selectFrom("stock_locations").select(["id", "site_id"]).where("id", "=", input.locationId).where("archived_at", "is", null).executeTakeFirst();
  if (!loc || loc.site_id !== item.site_id) throw new InputError("That location no longer exists.", "locationId");
  const qty = quantity(input.qty, "qty");
  const at = input.at ?? Date.now();
  const site = await siteOf(scope, item.site_id);
  const level = await scope.selectFrom("stock_levels").select(["id", "qty"]).where("stock_item_id", "=", item.id).where("location_id", "=", loc.id).executeTakeFirst();
  if (level) {
    await scope.updateTable("stock_levels").set({ qty, counted_at: at, counted_by: input.userId }).where("id", "=", level.id).execute();
  } else {
    await scope.insertInto("stock_levels", { id: crypto.randomUUID(), stock_item_id: item.id, location_id: loc.id, qty, counted_at: at, counted_by: input.userId }).execute();
  }
  await scope.insertInto("events", {
    id: crypto.randomUUID(), site_id: item.site_id, device_id: input.deviceId ?? null, device_seq: null, user_id: input.userId,
    type: "stock.counted", business_date: businessDate(at, site.time_zone, site.business_day_starts_minute), training: 0,
    payload: JSON.stringify({ itemId: item.id, locationId: loc.id, unit: item.unit, before: level?.qty ?? null, after: qty }),
    at, recorded_at: Date.now(),
  }).execute();
  return { itemId: item.id, locationId: loc.id, qty };
}

export interface StockView {
  site: { id: string; name: string };
  locations: { id: string; name: string }[];
  items: {
    id: string; ingredientId: string; name: string; unit: string; minQty: number | null; step: number;
    /** Quantity per location id, only for locations where the item is kept. */
    levels: Record<string, number>;
    total: number;
    /** Below the minimum for the whole site. */
    low: boolean;
    countedAt: number | null;
  }[];
}

export async function getStock(scope: CompanyScope, opts: { siteId?: string | null } = {}): Promise<StockView> {
  const site = await siteOf(scope, opts.siteId);
  const locations = await scope.selectFrom("stock_locations").select(["id", "name"]).where("site_id", "=", site.id).where("archived_at", "is", null).orderBy("position").orderBy("name_key").execute();
  const items = await scope.selectFrom("stock_items").innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.id", "stock_items.ingredient_id", "ingredients.name", "ingredients.name_key", "stock_items.unit", "stock_items.min_qty", "stock_items.step"])
    .where("stock_items.site_id", "=", site.id).where("stock_items.archived_at", "is", null).orderBy("ingredients.name_key").execute();
  const ids = items.map((i) => i.id);
  const levels = ids.length ? await scope.selectFrom("stock_levels").selectAll().where("stock_item_id", "in", ids).execute() : [];
  const open = new Set(locations.map((l) => l.id));
  return {
    site: { id: site.id, name: site.name },
    locations,
    items: items.map((i) => {
      const mine = levels.filter((l) => l.stock_item_id === i.id && open.has(l.location_id));
      const total = Math.round(mine.reduce((t, l) => t + l.qty, 0) * 10_000) / 10_000;
      const counted = mine.map((l) => l.counted_at).filter((x): x is number => x != null);
      return {
        id: i.id, ingredientId: i.ingredient_id, name: i.name, unit: i.unit, minQty: i.min_qty, step: i.step,
        levels: Object.fromEntries(mine.map((l) => [l.location_id, l.qty])),
        total, low: i.min_qty != null && total < i.min_qty, countedAt: counted.length ? Math.max(...counted) : null,
      };
    }),
  };
}

export const STOCK_UNITS = Object.keys(UNITS);
