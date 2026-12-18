import { createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { readAddons, type Addon } from "./addons.ts";
import { InputError } from "./errors.ts";

/**
 * Kitchen stations (ADR 0029, amendment "stations"): a kitchen may have a pasta station, a dessert station and so on, each with its own
 * display, and an order goes to the station that makes the dish. A station belongs to one site. Which station makes a dish is said per
 * dish and per site (`menu_item_stations`), with a shortcut that gives every dish of a category the same station. A dish without a
 * station at a site is shown by every kitchen display there, so nothing is ever sent nowhere.
 */
export interface Station {
  id: string;
  siteId: string;
  name: string;
  /** How many dishes it makes at its site. */
  dishes: number;
}

const cleanName = (raw: unknown): string => {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 40) throw new InputError("Give the station a name of 1 to 40 characters.", "name");
  return name;
};

/** The stations of one site (or of every site), in their order; archived ones are left out. */
export async function listStations(scope: CompanyScope, siteId?: string | null): Promise<Station[]> {
  let q = scope.selectFrom("stations").select(["id", "site_id", "name", "sort_order"]).where("archived_at", "is", null);
  if (siteId) q = q.where("site_id", "=", siteId);
  const rows = await q.orderBy("sort_order").orderBy("name").execute();
  const used = await scope.selectFrom("menu_item_stations").select(["station_id"]).execute();
  const count = new Map<string, number>();
  for (const u of used) count.set(u.station_id, (count.get(u.station_id) ?? 0) + 1);
  return rows.map((r) => ({ id: r.id, siteId: r.site_id, name: r.name, dishes: count.get(r.id) ?? 0 }));
}

async function siteOf(scope: CompanyScope, siteId: unknown): Promise<string> {
  const site =
    typeof siteId === "string" ? await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst() : undefined;
  if (!site) throw new InputError("Choose the site.", "siteId");
  return site.id;
}
async function nameFree(scope: CompanyScope, siteId: string, name: string, except?: string): Promise<void> {
  const same = (await listStations(scope, siteId)).find((s) => s.name.toLowerCase() === name.toLowerCase() && s.id !== except);
  if (same) throw new InputError("This site already has a station with that name.", "name");
}

export async function addStation(scope: CompanyScope, ctx: ChangeContext, input: { siteId: unknown; name: unknown }): Promise<string> {
  const siteId = await siteOf(scope, input.siteId);
  const name = cleanName(input.name);
  await nameFree(scope, siteId, name);
  const last = await scope
    .selectFrom("stations")
    .select((eb) => eb.fn.max("sort_order").as("n"))
    .where("site_id", "=", siteId)
    .executeTakeFirst();
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "stations",
    { id, site_id: siteId, name, sort_order: Number(last?.n ?? 0) + 1, archived_at: null },
    `Station ${name}`,
  );
  return id;
}

/**
 * The starting set: adds each name the site does not have yet (a name already there, in any capitals, is skipped), in the order given,
 * so pressing it twice changes nothing. The names come from the screen, in the person's language, and are checked like any other name.
 */
export async function addDefaultStations(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId: unknown; names: unknown },
): Promise<number> {
  const siteId = await siteOf(scope, input.siteId);
  if (!Array.isArray(input.names) || input.names.length === 0 || input.names.length > 12)
    throw new InputError("Choose 1 to 12 station names.", "names");
  let added = 0;
  for (const raw of input.names) {
    const name = cleanName(raw);
    const have = (await listStations(scope, siteId)).some((s) => s.name.toLowerCase() === name.toLowerCase());
    if (have) continue;
    await addStation(scope, ctx, { siteId, name });
    added += 1;
  }
  return added;
}

export async function renameStation(scope: CompanyScope, ctx: ChangeContext, id: string, input: { name: unknown }): Promise<boolean> {
  const row = await scope
    .selectFrom("stations")
    .select(["id", "site_id"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  const name = cleanName(input.name);
  await nameFree(scope, row.site_id, name, id);
  await updateRow(scope, ctx, "stations", id, { name }, `Station ${name}`);
  return true;
}

/** Takes a station away. Its dishes have no station at that site afterwards, so every kitchen display there shows them. */
export async function removeStation(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope
    .selectFrom("stations")
    .select(["id", "name"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  const label = `Station ${row.name}`;
  for (const d of await scope.selectFrom("menu_item_stations").select("id").where("station_id", "=", id).execute())
    await deleteRow(scope, ctx, "menu_item_stations", d.id, label);
  // The older column on a dish may still name it, so the row stays and is only hidden.
  await updateRow(scope, ctx, "stations", id, { archived_at: ctx.now ?? Date.now() }, label);
  return true;
}

export interface DishStation {
  id: string;
  name: string;
  category: string | null;
  stationId: string | null;
  /** The course it is served in (an id of the business's list) and its minutes to plate; the same at every site. */
  course: string | null;
  plateMinutes: number | null;
  /** What an order of it can get on top; the same at every site. */
  addons: Addon[];
}

/** Every dish on the menu with the station that makes it at one site. No price: a kitchen screen's settings may read this. */
export async function dishStations(scope: CompanyScope, siteId: string): Promise<DishStation[]> {
  const dishes = await scope
    .selectFrom("menu_items")
    .select(["id", "name", "category", "course", "plate_minutes", "addons"])
    .where("archived_at", "is", null)
    .orderBy("name")
    .execute();
  const live = new Set((await listStations(scope, siteId)).map((s) => s.id));
  const rows = await scope.selectFrom("menu_item_stations").select(["menu_item_id", "station_id"]).where("site_id", "=", siteId).execute();
  const of = new Map(rows.filter((r) => live.has(r.station_id)).map((r) => [r.menu_item_id, r.station_id]));
  return dishes.map((d) => ({
    id: d.id,
    name: d.name,
    category: d.category,
    stationId: of.get(d.id) ?? null,
    course: d.course,
    plateMinutes: d.plate_minutes,
    addons: readAddons(d.addons),
  }));
}

/** The station of each dish at a site, for whoever sorts orders: dish id to station id; a dish without one is not in the map. */
export async function stationOfDishes(scope: CompanyScope, siteId: string): Promise<Map<string, string>> {
  return new Map((await dishStations(scope, siteId)).flatMap((d) => (d.stationId ? [[d.id, d.stationId] as const] : [])));
}

async function put(scope: CompanyScope, ctx: ChangeContext, siteId: string, menuItemId: string, stationId: string | null, label: string) {
  const now = await scope
    .selectFrom("menu_item_stations")
    .select(["id", "station_id"])
    .where("menu_item_id", "=", menuItemId)
    .where("site_id", "=", siteId)
    .executeTakeFirst();
  if (now && now.station_id === stationId) return false;
  if (now && stationId) await updateRow(scope, ctx, "menu_item_stations", now.id, { station_id: stationId }, label);
  else if (now) await deleteRow(scope, ctx, "menu_item_stations", now.id, label);
  else if (stationId)
    await createRow(
      scope,
      ctx,
      "menu_item_stations",
      { id: crypto.randomUUID(), menu_item_id: menuItemId, site_id: siteId, station_id: stationId },
      label,
    );
  else return false;
  return true;
}

async function stationAt(scope: CompanyScope, siteId: string, stationId: unknown): Promise<{ id: string; name: string } | null> {
  if (stationId == null || stationId === "") return null;
  const found = (await listStations(scope, siteId)).find((s) => s.id === stationId);
  if (!found) throw new InputError("That station isn't at this site any more.", "stationId");
  return found;
}

/** Says which station makes one dish at one site; null takes the station away. */
export async function setDishStation(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId: unknown; menuItemId: unknown; stationId: unknown },
): Promise<void> {
  const siteId = await siteOf(scope, input.siteId);
  const dish =
    typeof input.menuItemId === "string"
      ? await scope.selectFrom("menu_items").select(["id", "name"]).where("id", "=", input.menuItemId).executeTakeFirst()
      : undefined;
  if (!dish) throw new InputError("That dish is no longer on the menu.", "menuItemId");
  const station = await stationAt(scope, siteId, input.stationId);
  await put(scope, ctx, siteId, dish.id, station?.id ?? null, `Station of ${dish.name}`);
}

/** The shortcut: every dish of one category gets the same station at a site (null takes it away). Returns how many dishes changed. */
export async function setCategoryStation(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId: unknown; category: unknown; stationId: unknown },
): Promise<number> {
  const siteId = await siteOf(scope, input.siteId);
  // An empty category means the dishes that have none.
  if (input.category != null && typeof input.category !== "string") throw new InputError("Choose a category.", "category");
  const category = (input.category ?? "").trim();
  const station = await stationAt(scope, siteId, input.stationId);
  const dishes = (await dishStations(scope, siteId)).filter((d) => (d.category ?? "") === category);
  if (!dishes.length) throw new InputError("No dish has that category.", "category");
  let changed = 0;
  for (const d of dishes)
    if (await put(scope, ctx, siteId, d.id, station?.id ?? null, `Station of ${category || "dishes without a category"}`)) changed += 1;
  return changed;
}
