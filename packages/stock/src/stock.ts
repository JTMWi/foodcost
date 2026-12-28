import { businessDate, createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { convertQty, isUnit, packCost, UNITS, wholeServings, type Pack } from "@foodcost/costing";
import { cleanName, InputError, loadPriceBook, nameKey, packOfRow, prepIngredientFor } from "@foodcost/kitchen";

/**
 * Stock per site: locations, the ingredients kept track of, and counts.
 * Setting up locations and items is recorded in the change history (undo);
 * a count is a fact, so it is written to the append-only events table and a
 * mistake is fixed by counting again.
 */

export async function siteOf(scope: CompanyScope, siteId?: string | null) {
  const q = scope.selectFrom("sites").select(["id", "name", "time_zone", "business_day_starts_minute"]).where("archived_at", "is", null);
  const site = siteId ? await q.where("id", "=", siteId).executeTakeFirst() : await q.orderBy("created_at").executeTakeFirst();
  if (!site) throw new InputError(siteId ? "That site doesn't exist." : "Add a site first.", "siteId");
  return site;
}

/**
 * The two sides of stock people see: "food" (bought food and what the kitchen makes itself) and "nonfood"
 * (supplies: cleaning products, packaging, small equipment). It is only a view of `ingredients.kind`; nothing
 * is stored, and no group means everything.
 */
export type StockGroup = "food" | "nonfood";
export function cleanGroup(v: unknown): StockGroup | null {
  if (v == null || v === "") return null;
  if (v === "food" || v === "nonfood") return v;
  throw new InputError("Choose food or non-food.", "group");
}
export const inGroup = (kind: string, group: StockGroup | null | undefined) => !group || (group === "nonfood") === (kind === "supply");

/** The most one count or move may say: a slip of a zero or two is caught, a whole warehouse in grams is not. */
export const QUANTITY_MAX = 10_000_000;

export const quantity = (v: unknown, field: string, what = "The quantity") => {
  // Number(null), Number("") and Number(false) are all 0: a quantity that is missing is not a count of nothing.
  const missing = v == null || typeof v === "boolean" || (typeof v === "string" && !v.trim());
  const n = missing ? Number.NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > QUANTITY_MAX)
    throw new InputError(`${what} is a number from 0 to ${QUANTITY_MAX.toLocaleString("en")}.`, field, {
      key: "{{what}} is a number from 0 to {{v1}}.",
      values: { what, v1: QUANTITY_MAX.toLocaleString("en") },
    });
  return Math.round(n * 10_000) / 10_000;
};

export async function createLocation(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { name: string; siteId?: string | null },
): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  const name = cleanName(input.name);
  const key = nameKey(name);
  const clash = await scope
    .selectFrom("stock_locations")
    .select(["id", "archived_at"])
    .where("site_id", "=", site.id)
    .where("name_key", "=", key)
    .executeTakeFirst();
  if (clash && clash.archived_at == null) throw new InputError("There is already a location with that name.", "name");
  // A place that was removed earlier comes back, with what was counted there before.
  if (clash) {
    await updateRow(scope, ctx, "stock_locations", clash.id, { name, archived_at: null }, `Location ${name}`);
    return clash.id;
  }
  const existing = await scope.selectFrom("stock_locations").select("id").where("site_id", "=", site.id).execute();
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "stock_locations",
    {
      id,
      site_id: site.id,
      name,
      name_key: key,
      position: existing.length,
      archived_at: null,
      created_at: ctx.now ?? Date.now(),
    },
    `Location ${name}`,
  );
  return id;
}

export async function renameLocation(scope: CompanyScope, ctx: ChangeContext, id: string, input: { name: string }) {
  const loc = await scope.selectFrom("stock_locations").select(["site_id", "name"]).where("id", "=", id).executeTakeFirst();
  if (!loc) throw new InputError("That location no longer exists.");
  const name = cleanName(input.name);
  const key = nameKey(name);
  const clash = await scope
    .selectFrom("stock_locations")
    .select("id")
    .where("site_id", "=", loc.site_id)
    .where("name_key", "=", key)
    .executeTakeFirst();
  if (clash && clash.id !== id) throw new InputError("There is already a location with that name.", "name");
  await updateRow(scope, ctx, "stock_locations", id, { name, name_key: key }, `Location ${name}`);
}

/**
 * The order a place is walked in: the items named, first to last. Items of the place not named keep no position and come after, by name.
 * Only the rows that change are written, with plain statements: it is a layout choice, not a stock change, so it has no history and no event.
 */
export async function setShelfOrder(scope: CompanyScope, locationId: string, itemIds: unknown): Promise<void> {
  if (!Array.isArray(itemIds) || itemIds.some((x) => typeof x !== "string"))
    throw new InputError("Send the items in the order they stand.", "itemIds");
  const ids = itemIds as string[];
  if (new Set(ids).size !== ids.length) throw new InputError("Each item can stand once.", "itemIds");
  const loc = await scope.selectFrom("stock_locations").select(["id", "archived_at"]).where("id", "=", locationId).executeTakeFirst();
  if (!loc || loc.archived_at != null) throw new InputError("That location no longer exists.");
  const rows = await scope
    .selectFrom("stock_levels")
    .select(["id", "stock_item_id", "shelf_pos"])
    .where("location_id", "=", locationId)
    .execute();
  const byItem = new Map(rows.map((r) => [r.stock_item_id, r]));
  if (ids.some((id) => !byItem.has(id))) throw new InputError("One of those items isn't kept in this place.", "itemIds");
  const want = new Map<string, number | null>(rows.map((r) => [r.id, null]));
  ids.forEach((id, n) => want.set(byItem.get(id)!.id, n));
  for (const r of rows) {
    const next = want.get(r.id) ?? null;
    if (next !== r.shelf_pos) await scope.updateTable("stock_levels").set({ shelf_pos: next }).where("id", "=", r.id).execute();
  }
}

/**
 * Stops using a place. Refused while stock is still there, so the stock value doesn't silently drop:
 * move it or count it as 0 first. Undo, or adding a place with the same name, brings it back.
 */
export async function archiveLocation(scope: CompanyScope, ctx: ChangeContext, id: string) {
  const loc = await scope.selectFrom("stock_locations").select(["site_id", "name", "archived_at"]).where("id", "=", id).executeTakeFirst();
  if (!loc || loc.archived_at != null) throw new InputError("That location no longer exists.");
  const left = await scope
    .selectFrom("stock_levels")
    .innerJoin("stock_items", "stock_items.id", "stock_levels.stock_item_id")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["ingredients.name"])
    .where("stock_levels.location_id", "=", id)
    .where("stock_items.archived_at", "is", null)
    .where("stock_levels.qty", "!=", 0)
    .orderBy("ingredients.name_key")
    .execute();
  if (left.length) {
    const names =
      left
        .slice(0, 3)
        .map((l) => l.name)
        .join(", ") + (left.length > 3 ? ` and ${left.length - 3} more` : "");
    throw new InputError(`There is still stock in ${loc.name} (${names}). Move it or count it as 0 first.`, undefined, {
      key: "There is still stock in {{name}} ({{names}}). Move it or count it as 0 first.",
      values: { name: loc.name, names },
    });
  }
  const open = await scope
    .selectFrom("stock_locations")
    .select("id")
    .where("site_id", "=", loc.site_id)
    .where("archived_at", "is", null)
    .execute();
  if (open.length <= 1) throw new InputError("This is the only place left. Add another place before removing this one.");
  await updateRow(scope, ctx, "stock_locations", id, { archived_at: ctx.now ?? Date.now() }, `Location ${loc.name}`);
}

/** Stops keeping track of an item. Its counts and history stay; tracking it again brings them back. */
export async function stopTracking(scope: CompanyScope, ctx: ChangeContext, id: string) {
  const item = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.archived_at", "ingredients.name"])
    .where("stock_items.id", "=", id)
    .executeTakeFirst();
  if (!item || item.archived_at != null) throw new InputError("That item is no longer kept track of.");
  await updateRow(scope, ctx, "stock_items", id, { archived_at: ctx.now ?? Date.now() }, `Stock ${item.name}`);
}

/** Puts an item in exactly these places: new places start at 0, a place is only dropped when nothing is there. */
async function setPlaces(
  scope: CompanyScope,
  ctx: ChangeContext,
  item: { id: string; site_id: string },
  locationIds: unknown,
  label: string,
) {
  const wanted = [...new Set(Array.isArray(locationIds) ? locationIds.map(String) : [])];
  if (!wanted.length) throw new InputError("Choose at least one location.", "locationIds");
  const open = await scope
    .selectFrom("stock_locations")
    .select(["id", "name"])
    .where("site_id", "=", item.site_id)
    .where("archived_at", "is", null)
    .execute();
  if (wanted.some((w) => !open.some((o) => o.id === w))) throw new InputError("One of those locations no longer exists.", "locationIds");
  const levels = await scope.selectFrom("stock_levels").select(["id", "location_id", "qty"]).where("stock_item_id", "=", item.id).execute();
  for (const l of levels) {
    if (wanted.includes(l.location_id) || !open.some((o) => o.id === l.location_id)) continue;
    if (l.qty !== 0)
      throw new InputError(
        `There is still some in ${open.find((o) => o.id === l.location_id)!.name}. Move it or count it as 0 first.`,
        "locationIds",
        {
          key: "There is still some in {{name}}. Move it or count it as 0 first.",
          values: { name: open.find((o) => o.id === l.location_id)!.name },
        },
      );
    await deleteRow(scope, ctx, "stock_levels", l.id, label);
  }
  for (const w of wanted) {
    if (levels.some((l) => l.location_id === w)) continue;
    await createRow(
      scope,
      ctx,
      "stock_levels",
      {
        id: crypto.randomUUID(),
        stock_item_id: item.id,
        location_id: w,
        qty: 0,
        counted_at: null,
        counted_by: null,
        shelf_pos: null,
        estimated: 0,
      },
      label,
    );
  }
}

export interface TrackInput {
  /** Something from the price list, or (instead) `recipeId`: something the kitchen makes itself. */
  ingredientId?: string | null;
  /** A recipe that says how much it makes: its stock is counted in a unit of that kind and filled when it is made. */
  recipeId?: string | null;
  unit: string;
  minQty?: number | null;
  step?: number | null;
  locationIds: string[];
  siteId?: string | null;
  /** "Order up to" for the site; ordering suggests enough to reach it. */
  parQty?: number | null;
  /** How it is bought and counted, e.g. "case"; both or neither. */
  packName?: string | null;
  /** How much of `unit` one pack holds. */
  packSize?: number | null;
  /** How much of `unit` one glass or measure is (bar: a 25 cl glass from a keg); empty = not said. */
  servingSize?: number | null;
  /** Percent of a keg or open bottle lost to foam, spills and dregs; empty = none. */
  lossPercent?: number | null;
}

/** The size of one glass or measure: empty, or more than 0. */
function cleanServing(v: unknown): number | null {
  if (v == null || v === "") return null;
  const q = quantity(v, "servingSize", "The size of a glass");
  if (q === 0) throw new InputError("The size of a glass is more than 0.", "servingSize");
  return q;
}

/** What is lost to foam, spills and dregs: empty, or a percentage from 0 to 50 (more than that is a leak, not a loss). */
function cleanLoss(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "boolean" ? Number.NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 50) throw new InputError("What is lost is a percentage from 0 to 50.", "lossPercent");
  return Math.round(n * 100) / 100;
}

/** Pack name and size together, or neither. */
function cleanPack(name: unknown, size: unknown): { pack_name: string | null; pack_size: number | null } {
  const n = name == null ? "" : String(name).trim().replace(/\s+/g, " ").slice(0, 40);
  if (size == null || size === "") {
    if (n) throw new InputError("Say how much one pack holds.", "packSize");
    return { pack_name: null, pack_size: null };
  }
  const q = quantity(size, "packSize", "The pack size");
  if (q === 0) throw new InputError("The pack size is more than 0.", "packSize");
  return { pack_name: n || "pack", pack_size: q };
}

/** "Order up to": empty, or at least the minimum. */
function cleanPar(v: unknown, min: number | null): number | null {
  if (v == null || v === "") return null;
  const q = quantity(v, "parQty", "Order up to");
  if (min != null && q < min) throw new InputError("Order up to is at least the minimum.", "parQty");
  return q;
}

/** Starts keeping track of an ingredient at a site, in the given locations (starting at 0 until counted). */
export async function trackItem(scope: CompanyScope, ctx: ChangeContext, input: TrackInput): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  if (input.recipeId != null && input.ingredientId != null) throw new InputError("Choose an ingredient or a recipe, not both.", "recipeId");
  if (!isUnit(input.unit)) throw new InputError("Choose a unit from the list.", "unit");
  let ing: { id: string; name: string } | undefined;
  if (input.recipeId != null) {
    if (typeof input.recipeId !== "string") throw new InputError("Choose a recipe.", "recipeId");
    const prep = await prepIngredientFor(scope, ctx, input.recipeId);
    if (convertQty(1, input.unit, prep.yieldUnit) == null)
      throw new InputError(`The recipe says how much it makes in ${prep.yieldUnit}: choose a unit of that kind.`, "unit", {
        key: "The recipe says how much it makes in {{yieldUnit}}: choose a unit of that kind.",
        values: { yieldUnit: prep.yieldUnit },
      });
    ing = { id: prep.ingredientId, name: prep.name };
  } else {
    if (typeof input.ingredientId !== "string") throw new InputError("Choose an ingredient from the price list.", "ingredientId");
    ing = await scope
      .selectFrom("ingredients")
      .select(["id", "name"])
      .where("id", "=", input.ingredientId)
      .where("kind", "!=", "prep")
      .executeTakeFirst();
  }
  if (!ing) throw new InputError("Choose an ingredient from the price list.", "ingredientId");
  const taken = await scope
    .selectFrom("stock_items")
    .select(["id", "archived_at"])
    .where("site_id", "=", site.id)
    .where("ingredient_id", "=", ing.id)
    .executeTakeFirst();
  if (taken && taken.archived_at == null)
    throw new InputError(
      input.recipeId != null ? "This recipe is already kept track of here." : "This ingredient is already kept track of here.",
      input.recipeId != null ? "recipeId" : "ingredientId",
    );
  const minQty = input.minQty == null ? null : quantity(input.minQty, "minQty", "The minimum");
  const parQty = cleanPar(input.parQty, minQty);
  const step = input.step == null ? 1 : quantity(input.step, "step", "The step");
  if (step === 0) throw new InputError("The step is more than 0.", "step");
  const locations = [...new Set(input.locationIds ?? [])];
  if (!locations.length) throw new InputError("Choose at least one location.", "locationIds");
  const found = await scope
    .selectFrom("stock_locations")
    .select("id")
    .where("site_id", "=", site.id)
    .where("id", "in", locations)
    .where("archived_at", "is", null)
    .execute();
  if (found.length !== locations.length) throw new InputError("One of those locations no longer exists.", "locationIds");

  const label = `Stock ${ing.name}`;
  const pack = cleanPack(input.packName, input.packSize);
  const serving = { serving_size: cleanServing(input.servingSize), loss_percent: cleanLoss(input.lossPercent) };
  // Tracked before and stopped: it comes back with its counts and history, and the new settings.
  if (taken) {
    await updateRow(
      scope,
      ctx,
      "stock_items",
      taken.id,
      { unit: input.unit, min_qty: minQty, par_qty: parQty, step, ...pack, ...serving, archived_at: null },
      label,
    );
    await setPlaces(scope, ctx, { id: taken.id, site_id: site.id }, locations, label);
    return taken.id;
  }
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "stock_items",
    {
      id,
      site_id: site.id,
      ingredient_id: ing.id,
      unit: input.unit,
      min_qty: minQty,
      par_qty: parQty,
      step,
      ...pack,
      ...serving,
      archived_at: null,
      created_at: ctx.now ?? Date.now(),
    },
    label,
  );
  for (const l of locations) {
    await createRow(
      scope,
      ctx,
      "stock_levels",
      {
        id: crypto.randomUUID(),
        stock_item_id: id,
        location_id: l,
        qty: 0,
        counted_at: null,
        counted_by: null,
        shelf_pos: null,
        estimated: 0,
      },
      label,
    );
  }
  return id;
}

export async function updateItem(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: {
    minQty?: number | null;
    parQty?: number | null;
    step?: number;
    packName?: string | null;
    packSize?: number | null;
    servingSize?: number | null;
    lossPercent?: number | null;
    locationIds?: string[];
  },
) {
  const item = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.id", "stock_items.site_id", "ingredients.name", "stock_items.min_qty", "stock_items.par_qty"])
    .where("stock_items.id", "=", id)
    .where("stock_items.archived_at", "is", null)
    .executeTakeFirst();
  if (!item) throw new InputError("That item is no longer kept track of.");
  if (input.locationIds !== undefined) await setPlaces(scope, ctx, item, input.locationIds, `Stock ${item.name}`);
  const patch: {
    min_qty?: number | null;
    par_qty?: number | null;
    step?: number;
    pack_name?: string | null;
    pack_size?: number | null;
    serving_size?: number | null;
    loss_percent?: number | null;
  } = {};
  if ("servingSize" in input) patch.serving_size = cleanServing(input.servingSize);
  if ("lossPercent" in input) patch.loss_percent = cleanLoss(input.lossPercent);
  if ("packSize" in input || "packName" in input) Object.assign(patch, cleanPack(input.packName, input.packSize));
  if ("minQty" in input) patch.min_qty = input.minQty == null ? null : quantity(input.minQty, "minQty", "The minimum");
  if ("parQty" in input || ("minQty" in input && item.par_qty != null))
    patch.par_qty = cleanPar("parQty" in input ? input.parQty : item.par_qty, "minQty" in input ? patch.min_qty! : item.min_qty);
  if (input.step !== undefined) {
    patch.step = quantity(input.step, "step", "The step");
    if (patch.step === 0) throw new InputError("The step is more than 0.", "step");
  }
  if (Object.keys(patch).length) await updateRow(scope, ctx, "stock_items", id, patch, `Stock ${item.name}`);
}

export interface CountInput {
  itemId: string;
  locationId: string;
  /** Loose amount in the item's unit (with packs: what is left over). */
  qty: number;
  /** Whole packs counted; needs a pack size on the item. */
  packs?: number | null;
  /**
   * An open bottle or keg counted by eye: the share of one pack still in it, from 0 to 1 (0.5 = half). It stands for the loose amount
   * (`qty` is then left out or 0), needs a pack size, and makes the count an estimate.
   */
  open?: number | null;
  /** The count is a guess (an open bottle looked at, a keg lifted): the place says so until it is counted exactly. */
  estimated?: boolean;
  userId: string | null;
  deviceId?: string | null;
  /** When it was counted. A count sent later (counted without signal) keeps this time. */
  at?: number;
  /** The stocktake this count belongs to (see stocktake.ts). */
  stocktakeId?: string | null;
  /** The sender's own id for this count: sending it again does nothing. */
  eventId?: string | null;
}

export interface CountResult {
  itemId: string;
  locationId: string;
  /** The level now. */
  qty: number;
  /** What was counted, in the item's unit (packs included). */
  counted: number;
  /** This event id was already recorded: nothing was done again. */
  duplicate?: boolean;
  /** The count was an estimate. */
  estimated?: boolean;
  /** A later count of the same place was already in: this one is kept as history only. */
  superseded?: boolean;
  /** The stocktake had ended before this count was made: it is kept as an ordinary count. */
  outsideStocktake?: boolean;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stock movements that change levels, and which way (usage.ts, moves.ts). stock.moved carries signed amounts.
 * A recipe made for stock puts what it makes into its own stock in the same production.made event:
 * that move has a negative amount, so "taken off" times -1 adds it.
 */
export const MOVES: Record<string, 1 | -1> = {
  "production.made": -1,
  "sale.recorded": -1,
  "stock.wasted": -1,
  "stock.received": 1,
  "stock.moved": 1,
  "stock.transferred": 1,
};

/**
 * Records a count: the quantity in one location at one moment. Adds the
 * location to the item when it wasn't there yet.
 *
 * A count is the truth at the moment it was made. When it arrives later
 * (a phone without signal in the cooler), stock that moved there since that
 * moment is applied on top, and a count made after it wins.
 */
export async function recordCount(scope: CompanyScope, input: CountInput): Promise<CountResult> {
  if (input.eventId != null && !ID.test(input.eventId)) throw new InputError("The count id is not valid.", "eventId");
  if (input.eventId) {
    await scope.lock(`event:${input.eventId}`);
    const seen = await scope.selectFrom("events").select(["type", "payload"]).where("id", "=", input.eventId).executeTakeFirst();
    if (seen) {
      if (seen.type !== "stock.counted") throw new InputError("That id is already used for something else.", "eventId");
      const p = JSON.parse(seen.payload) as { itemId: string; locationId: string; after: number; counted?: number };
      return { itemId: p.itemId, locationId: p.locationId, qty: p.after, counted: p.counted ?? p.after, duplicate: true };
    }
  }
  const item = await scope
    .selectFrom("stock_items")
    .select(["id", "site_id", "ingredient_id", "unit", "pack_size"])
    .where("id", "=", input.itemId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!item) throw new InputError("That item is no longer kept track of.", "itemId");
  const loc = await scope
    .selectFrom("stock_locations")
    .select(["id", "site_id"])
    .where("id", "=", input.locationId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!loc || loc.site_id !== item.site_id) throw new InputError("That location no longer exists.", "locationId");
  // A missing amount is not a count of nothing, except beside a share of an open pack, which stands for it.
  let loose = quantity(input.open != null && input.qty == null ? 0 : input.qty, "qty");
  let open: number | null = null;
  if (input.open != null) {
    if (!item.pack_size) throw new InputError("This item has no pack size: count it loose.", "open");
    const f = typeof input.open === "boolean" ? Number.NaN : Number(input.open);
    if (!Number.isFinite(f) || f < 0 || f > 1) throw new InputError("What is left in the open pack is a share from 0 to 1.", "open");
    if (loose !== 0) throw new InputError("Count an open pack by its share, or loose, not both.", "open");
    open = Math.round(f * 10_000) / 10_000;
    loose = Math.round(open * item.pack_size * 10_000) / 10_000;
  }
  const estimated = open != null || input.estimated === true;
  let packs = 0;
  if (input.packs != null && Number(input.packs) !== 0) {
    if (!item.pack_size) throw new InputError("This item has no pack size: count it loose.", "packs");
    packs = Number(input.packs);
    if (!Number.isInteger(packs) || packs < 0 || packs > 1_000_000) throw new InputError("Packs are a whole number of 0 or more.", "packs");
  }
  const counted = Math.round((packs * (item.pack_size ?? 0) + loose) * 10_000) / 10_000;
  const now = Date.now();
  // A phone whose clock runs ahead can't put a count in the future.
  const at = Math.min(input.at ?? now, now);
  const site = await siteOf(scope, item.site_id);
  let stocktakeId = input.stocktakeId || null;
  let outsideStocktake = false;
  if (stocktakeId) {
    const take = await scope
      .selectFrom("events")
      .select(["site_id", "recorded_at"])
      .where("id", "=", stocktakeId)
      .where("type", "=", "stocktake.started")
      .executeTakeFirst();
    if (!take || take.site_id !== item.site_id) throw new InputError("That stocktake doesn't exist at this site.", "stocktakeId");
    // A finished or cancelled stocktake keeps its results: only a count made before it ended
    // (sent late, from a phone without signal) still joins it. A later one is an ordinary count.
    const ends = await scope
      .selectFrom("events")
      .select(["payload", "at"])
      .where("site_id", "=", item.site_id)
      .where("type", "in", ["stocktake.finished", "stocktake.cancelled"])
      .where("recorded_at", ">=", take.recorded_at)
      .execute();
    const ended = ends.find((e) => (JSON.parse(e.payload) as { stocktakeId?: string }).stocktakeId === stocktakeId);
    if (ended && at > ended.at) {
      stocktakeId = null;
      outsideStocktake = true;
    }
  }

  await scope.lock(`stock-item:${item.id}`);
  let levelQuery = scope
    .selectFrom("stock_levels")
    .select(["id", "qty", "counted_at"])
    .where("stock_item_id", "=", item.id)
    .where("location_id", "=", loc.id);
  if (scope.kind === "postgres") levelQuery = levelQuery.forUpdate();
  const level = await levelQuery.executeTakeFirst();
  const superseded = level?.counted_at != null && level.counted_at > at;
  let after = level?.qty ?? 0;
  if (!superseded) {
    after = counted;
    if (at < now)
      after = Math.max(0, Math.round((counted + (await movedSince(scope, item.site_id, item.id, loc.id, at))) * 10_000) / 10_000);
    if (level) {
      await scope
        .updateTable("stock_levels")
        .set({ qty: after, counted_at: at, counted_by: input.userId, estimated: estimated ? 1 : 0 })
        .where("id", "=", level.id)
        .execute();
    } else {
      await scope
        .insertInto("stock_levels", {
          id: crypto.randomUUID(),
          stock_item_id: item.id,
          location_id: loc.id,
          qty: after,
          counted_at: at,
          counted_by: input.userId,
          estimated: estimated ? 1 : 0,
        })
        .execute();
    }
  }
  await scope
    .insertInto("events", {
      id: input.eventId ?? crypto.randomUUID(),
      site_id: item.site_id,
      device_id: input.deviceId ?? null,
      device_seq: null,
      user_id: input.userId,
      type: "stock.counted",
      business_date: businessDate(at, site.time_zone, site.business_day_starts_minute),
      training: 0,
      payload: JSON.stringify({
        itemId: item.id,
        locationId: loc.id,
        unit: item.unit,
        before: level?.qty ?? null,
        after,
        counted,
        ...(packs ? { packs, packSize: item.pack_size } : {}),
        ...(estimated ? { estimated: true } : {}),
        ...(open != null ? { open } : {}),
        ...unitCentsNow(await packOf(scope, item.ingredient_id), item.unit),
        ...(stocktakeId ? { stocktakeId } : {}),
        ...(superseded ? { superseded: true } : {}),
      }),
      at,
      recorded_at: now,
    })
    .execute();
  return {
    itemId: item.id,
    locationId: loc.id,
    qty: after,
    counted,
    ...(estimated ? { estimated: true } : {}),
    ...(superseded ? { superseded: true } : {}),
    ...(outsideStocktake ? { outsideStocktake: true } : {}),
  };
}

/** How much stock moved in or out of one place after `at` (already applied to its level). */
async function movedSince(scope: CompanyScope, siteId: string, itemId: string, locationId: string, at: number): Promise<number> {
  const rows = await scope
    .selectFrom("events")
    .select(["type", "payload"])
    .where("site_id", "=", siteId)
    .where("type", "in", Object.keys(MOVES))
    .where("at", ">", at)
    .where("training", "=", 0)
    .execute();
  let delta = 0;
  for (const r of rows) {
    const p = JSON.parse(r.payload) as { moves?: { itemId: string; locationId: string; qty: number; late?: boolean }[] };
    // A move marked late never changed the level (usage.ts), so there is nothing of it to put on top.
    for (const m of p.moves ?? []) if (m.itemId === itemId && m.locationId === locationId && !m.late) delta += MOVES[r.type]! * m.qty;
  }
  return delta;
}

export interface StockView {
  site: { id: string; name: string };
  locations: { id: string; name: string }[];
  items: {
    id: string;
    ingredientId: string;
    name: string;
    unit: string;
    minQty: number | null;
    parQty: number | null;
    step: number;
    packName: string | null;
    packSize: number | null;
    /** A supply (cleaning products, packaging) rather than food. */
    supply: boolean;
    /** Made here from a recipe, not bought: filled when the recipe is made. */
    made: boolean;
    /** The recipe it is made from, when `made`. */
    recipeId: string | null;
    /**
     * `made` only: the whole servings the total still is, rounded down (1.7 kg of 250 g servings: 6). The exact
     * amount is `total`, shown beside it. Null when the recipe doesn't say how much it makes in a unit like the stock's.
     */
    servings?: number | null;
    /** `made` only: how much one serving is, in the item's unit (0.25 for 250 g servings kept in kg); null like `servings`. */
    servingQty?: number | null;
    /** Quantity per location id, only for locations where the item is kept. */
    levels: Record<string, number>;
    /** One glass or measure in the item's unit, and what is lost to foam and dregs; null where not said. */
    servingSize: number | null;
    lossPercent: number | null;
    /** Whole drinks the total makes (after the loss), when a glass size is set. */
    drinks: number | null;
    /** The places whose last count was an estimate (an open bottle by eye); the total is then partly a guess. */
    estimatedIn: string[];
    /** Where the item stands in the order each place is walked (0 first), only where one was set. */
    shelf: Record<string, number>;
    total: number;
    /** Below the minimum for the whole site. */
    low: boolean;
    countedAt: number | null;
    /** What the total is worth at today's price; only with `withValue`, null without a usable price. */
    valueCents?: number | null;
  }[];
  /** Sum of the items' value; only with `withValue`. Items without a price are left out (see `unpriced`). */
  valueCents?: number;
  unpriced?: number;
}

/**
 * What `qty` `unit` of an ingredient is worth at a pack price; null when that can't be worked out.
 * The pack comes from the price book (`loadPacks`), so it knows what the ingredient weighs: stock
 * counted in litres of something bought by the kilo has a value too.
 */
export function stockValue(qty: number, unit: string, pack: Pack | null | undefined): number | null {
  if (qty === 0) return 0;
  if (!pack) return null;
  const c = packCost(qty, unit, pack);
  return c.cents == null ? null : c.cents;
}

/** Today's pack per ingredient id; what the kitchen makes itself is worth what its recipe costs. */
export async function loadPacks(scope: CompanyScope): Promise<(ingredientId: string) => Pack | null> {
  const book = await loadPriceBook(scope);
  return (id) => book.pack(id);
}

/** One ingredient's pack today, without loading the whole price list (a count is one item). */
async function packOf(scope: CompanyScope, ingredientId: string): Promise<Pack | null> {
  const i = await scope
    .selectFrom("ingredients")
    .select(["kind", "pack_price_cents", "pack_qty", "pack_unit", "nutrition"])
    .where("id", "=", ingredientId)
    .executeTakeFirst();
  if (!i) return null;
  return i.kind === "prep" ? (await loadPacks(scope))(ingredientId) : packOfRow(i);
}

/**
 * The price of one `unit` at this moment, as it is written on a stock event (`unitCents`): reports
 * about a past period use it, so a later price change doesn't change what that period cost.
 * Nothing when there is no usable price: the event then has no `unitCents`.
 */
export function unitCentsNow(pack: Pack | null | undefined, unit: string): { unitCents?: number } {
  const c = pack ? packCost(1, unit, pack).cents : null;
  return c == null ? {} : { unitCents: Math.round(c * 10_000) / 10_000 };
}

/** What an amount on a stock event was worth: at the price written on it, else (older events) at today's. */
export function valueThen(qty: number, unit: string, unitCents: number | null | undefined, pack: Pack | null | undefined): number | null {
  return unitCents != null ? qty * unitCents : stockValue(qty, unit, pack);
}

export async function getStock(
  scope: CompanyScope,
  opts: { siteId?: string | null; withValue?: boolean; group?: StockGroup | null } = {},
): Promise<StockView> {
  const site = await siteOf(scope, opts.siteId);
  const locations = await scope
    .selectFrom("stock_locations")
    .select(["id", "name"])
    .where("site_id", "=", site.id)
    .where("archived_at", "is", null)
    .orderBy("position")
    .orderBy("name_key")
    .execute();
  const items = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select([
      "stock_items.id",
      "stock_items.ingredient_id",
      "ingredients.name",
      "ingredients.name_key",
      "ingredients.kind",
      "stock_items.unit",
      "stock_items.min_qty",
      "stock_items.par_qty",
      "stock_items.step",
      "stock_items.pack_name",
      "stock_items.pack_size",
      "stock_items.serving_size",
      "stock_items.loss_percent",
    ])
    .where("stock_items.site_id", "=", site.id)
    .where("stock_items.archived_at", "is", null)
    .orderBy("ingredients.name_key")
    .execute()
    .then((rows) => rows.filter((i) => inGroup(i.kind, opts.group)));
  const ids = items.map((i) => i.id);
  const levels = ids.length ? await scope.selectFrom("stock_levels").selectAll().where("stock_item_id", "in", ids).execute() : [];
  const open = new Set(locations.map((l) => l.id));
  const packs = opts.withValue ? await loadPacks(scope) : null;
  const madeFrom = new Map(
    items.some((i) => i.kind === "prep")
      ? (
          await scope
            .selectFrom("recipes")
            .select(["id", "prep_ingredient_id", "servings", "yield_qty", "yield_unit"])
            .where("prep_ingredient_id", "is not", null)
            .execute()
        ).map((r) => [r.prep_ingredient_id!, r])
      : [],
  );
  const view: StockView = {
    site: { id: site.id, name: site.name },
    locations,
    items: items.map((i) => {
      const mine = levels.filter((l) => l.stock_item_id === i.id && open.has(l.location_id));
      const total = Math.round(mine.reduce((t, l) => t + l.qty, 0) * 10_000) / 10_000;
      const counted = mine.map((l) => l.counted_at).filter((x): x is number => x != null);
      const recipe = madeFrom.get(i.ingredient_id);
      return {
        id: i.id,
        ingredientId: i.ingredient_id,
        name: i.name,
        unit: i.unit,
        minQty: i.min_qty,
        parQty: i.par_qty,
        step: i.step,
        packName: i.pack_name,
        packSize: i.pack_size,
        supply: i.kind === "supply",
        made: i.kind === "prep",
        recipeId: recipe?.id ?? null,
        ...(i.kind === "prep" ? servingsLeft(total, i.unit, recipe) : {}),
        servingSize: i.serving_size,
        lossPercent: i.loss_percent,
        drinks: drinksIn(total, i.serving_size, i.loss_percent),
        estimatedIn: mine.filter((l) => l.estimated === 1).map((l) => l.location_id),
        levels: Object.fromEntries(mine.map((l) => [l.location_id, l.qty])),
        shelf: Object.fromEntries(mine.filter((l) => l.shelf_pos != null).map((l) => [l.location_id, l.shelf_pos!])),
        total,
        low: i.min_qty != null && total < i.min_qty,
        countedAt: counted.length ? Math.max(...counted) : null,
        ...(packs ? { valueCents: stockValue(total, i.unit, packs(i.ingredient_id)) } : {}),
      };
    }),
  };
  if (opts.withValue) {
    view.valueCents = Math.round(view.items.reduce((t, i) => t + (i.valueCents ?? 0), 0));
    view.unpriced = view.items.filter((i) => i.valueCents == null).length;
  }
  return view;
}

/** Whole drinks in `qty` when one is `serving` big and `loss` percent is lost on the way; null when no glass size is set. */
export function drinksIn(qty: number, serving: number | null | undefined, loss: number | null | undefined): number | null {
  if (!serving || serving <= 0) return null;
  // Rounded first, so 3 x 25 cl out of 75 cl is 3 drinks, not 2.999999.
  return Math.floor(Math.round(((qty * (1 - (loss ?? 0) / 100)) / serving) * 1e6) / 1e6);
}

/** What is left of a recipe kept ready-made, in whole servings (rounded down), and the size of one serving in the stock's unit. */
function servingsLeft(
  total: number,
  unit: string,
  recipe: { servings: number; yield_qty: number | null; yield_unit: string | null } | undefined,
): { servings: number | null; servingQty: number | null } {
  const made = recipe && recipe.yield_qty && recipe.yield_unit ? { qty: recipe.yield_qty, unit: recipe.yield_unit } : null;
  const servings = wholeServings({ qty: total, unit }, recipe && { servings: recipe.servings, yield: made });
  const batch = made ? convertQty(made.qty, made.unit, unit) : null;
  return { servings, servingQty: servings == null || batch == null ? null : batch / recipe!.servings };
}

export const STOCK_UNITS = Object.keys(UNITS);
