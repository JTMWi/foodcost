import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";

/**
 * The floor plan (ADR 0037): per site, zones (a terrace, a bar, the main room) and tables with their seats. One table model for
 * reservations now and for table service later. A table's place is a fraction of the room in thousandths (0 to 1000), never pixels.
 */
export const SHAPES = ["round", "square", "rect"] as const;
export type Shape = (typeof SHAPES)[number];

export interface Zone {
  id: string;
  siteId: string;
  name: string;
  /** How many tables it holds. */
  tables: number;
  /** Its outline on the plan (3 or more corners, thousandths of the room); null = none. */
  area: Point[] | null;
}
/** What a piece of furniture can be, and the size in thousandths of the room that it has at 100 %. */
export const ITEM_KINDS = {
  bench: { w: 160, h: 50 },
  bar: { w: 300, h: 70 },
  counter: { w: 240, h: 70 },
  sofa: { w: 160, h: 80 },
  plant: { w: 60, h: 60 },
  door: { w: 90, h: 20 },
  window: { w: 100, h: 20 },
  stairs: { w: 120, h: 160 },
  cupboard: { w: 100, h: 50 },
  // The kitchen (see ROOM_KINDS): what stands in it besides stations and stock locations, which are marks.
  fridge: { w: 80, h: 80 },
  freezer: { w: 80, h: 80 },
  shelving: { w: 140, h: 50 },
  sink: { w: 100, h: 70 },
  oven: { w: 90, h: 80 },
  hob: { w: 100, h: 80 },
  worktop: { w: 220, h: 70 },
  dishwasher: { w: 80, h: 70 },
} as const;
export type ItemKind = keyof typeof ITEM_KINDS;
/** The two plans of a site: the dining room (the tables and what stands around them) and the kitchen. */
export const ROOMS = ["dining", "kitchen"] as const;
export type Room = (typeof ROOMS)[number];
/** Which furniture belongs in which room. */
export const ROOM_KINDS: Record<Room, readonly ItemKind[]> = {
  dining: ["bench", "bar", "counter", "sofa", "plant", "door", "window", "stairs", "cupboard"],
  kitchen: ["fridge", "freezer", "shelving", "sink", "oven", "hob", "worktop", "dishwasher", "door", "window", "stairs", "cupboard"],
};
export function roomOf(raw: unknown): Room {
  if (raw === undefined || raw === null || raw === "") return "dining";
  if (typeof raw === "string" && (ROOMS as readonly string[]).includes(raw)) return raw as Room;
  throw new InputError("Choose the dining room or the kitchen.", "room");
}
/** A piece of furniture: placed, resized and turned, never reshaped, never bookable. */
export interface Item {
  id: string;
  siteId: string;
  kind: ItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, 0 to 359. */
  rotation: number;
  /** `#rrggbb`, or null for the look's own colour. */
  color: string | null;
}
export interface FloorTable {
  id: string;
  siteId: string;
  zoneId: string | null;
  name: string;
  seats: number;
  /** The smallest party worth giving this table; null = any. */
  minParty: number | null;
  shape: Shape;
  x: number;
  y: number;
  w: number;
  h: number;
  /** False keeps it from being joined to other tables for a large party. */
  combinable: boolean;
  /** The corners when the table was reshaped (3 or more, thousandths of the room); null = the plain box or ellipse. */
  points: Point[] | null;
  /** `#rrggbb`, or null for the look's own colour. */
  color: string | null;
  /** Where each chair stands, as fractions of the table's box; null = the plan spreads them round the table. */
  chairs: [number, number][] | null;
}
export type Point = [number, number];
/** A wall or a division: a line through two or more points, `thickness` in thousandths of the room. Not bookable. */
export interface Wall {
  id: string;
  siteId: string;
  points: Point[];
  thickness: number;
}
/** A kitchen station or a stock location placed on the kitchen plan. */
export interface Mark {
  id: string;
  siteId: string;
  /** What it stands for: exactly one of the two ids is set. */
  kind: "station" | "storage";
  stationId: string | null;
  locationId: string | null;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}
/** A station or stock location of the site that is not on the kitchen plan yet. */
export interface Unplaced {
  kind: "station" | "storage";
  id: string;
  name: string;
}
export interface Plan {
  zones: Zone[];
  tables: FloorTable[];
  walls: Wall[];
  items: Item[];
  /** Every seat on the plan. */
  seats: number;
  /** The kitchen plan only: stations and stock locations placed on it, and the ones still to place. */
  marks: Mark[];
  unplaced: Unplaced[];
}

export const SEATS_MAX = 200;
/** The room is 1000 wide and 1000 high. */
export const ROOM = 1000;
export const SIZE_MIN = 20;
export const POINTS_MAX = 24;
export const THICKNESS_MIN = 4;
export const THICKNESS_MAX = 60;

/** Points read from a list or from the stored text: whole numbers inside the room, `min` to `POINTS_MAX` of them; null when not. */
function readPoints(raw: unknown, min: number): Point[] | null {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list) || list.length < min || list.length > POINTS_MAX) return null;
  const out: Point[] = [];
  for (const p of list) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [x, y] = p as unknown[];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) return null;
    if (x < 0 || x > ROOM || y < 0 || y > ROOM) return null;
    out.push([x, y]);
  }
  return out;
}
/** The box around some points. */
function boxOf(points: readonly Point[]): { x: number; y: number; w: number; h: number } {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** A name tidied up, or null when it is empty or longer than `max`. */
const tidy = (raw: unknown, max: number): string | null => {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  return name && name.length <= max ? name : null;
};
const whole = (raw: unknown, min: number, max: number, message: string, field: string): number => {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > max) throw new InputError(message, field);
  return raw;
};

export async function siteOf(scope: CompanyScope, siteId: unknown): Promise<string> {
  const site =
    typeof siteId === "string" ? await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst() : undefined;
  if (!site) throw new InputError("Choose the site.", "siteId");
  return site.id;
}

/** The zones and tables of one site (or of every site), in their order. */
export async function listPlan(scope: CompanyScope, siteId?: string | null, roomRaw?: unknown): Promise<Plan> {
  const room = roomOf(roomRaw);
  let zq = scope.selectFrom("floor_zones").selectAll().where("archived_at", "is", null);
  let tq = scope.selectFrom("floor_tables").selectAll().where("archived_at", "is", null);
  let wq = scope.selectFrom("floor_walls").selectAll().where("archived_at", "is", null).where("room", "=", room);
  if (siteId) {
    zq = zq.where("site_id", "=", siteId);
    tq = tq.where("site_id", "=", siteId);
    wq = wq.where("site_id", "=", siteId);
  }
  const walls = await wq.orderBy("sort_order").orderBy("id").execute();
  let iq = scope.selectFrom("floor_items").selectAll().where("archived_at", "is", null).where("room", "=", room);
  if (siteId) iq = iq.where("site_id", "=", siteId);
  const items = await iq.orderBy("sort_order").orderBy("id").execute();
  const zones = room === "dining" ? await zq.orderBy("sort_order").orderBy("name").execute() : [];
  const tables = room === "dining" ? await tq.orderBy("sort_order").orderBy("name").execute() : [];
  const { marks, unplaced } = room === "kitchen" ? await listMarks(scope, siteId ?? null) : { marks: [], unplaced: [] };
  const count = new Map<string, number>();
  for (const t of tables) if (t.zone_id) count.set(t.zone_id, (count.get(t.zone_id) ?? 0) + 1);
  return {
    zones: zones.map((z) => ({
      id: z.id,
      siteId: z.site_id,
      name: z.name,
      tables: count.get(z.id) ?? 0,
      area: z.area == null ? null : readPoints(z.area, 3),
    })),
    tables: tables.map((t) => ({
      id: t.id,
      siteId: t.site_id,
      zoneId: t.zone_id,
      name: t.name,
      seats: Number(t.seats),
      minParty: t.min_party == null ? null : Number(t.min_party),
      shape: t.shape,
      x: Number(t.x),
      y: Number(t.y),
      w: Number(t.w),
      h: Number(t.h),
      combinable: t.combinable === 1,
      points: t.points == null ? null : readPoints(t.points, 3),
      color: t.color ?? null,
      chairs: readChairs(t.chairs),
    })),
    items: items.flatMap((i) =>
      i.kind in ITEM_KINDS
        ? [
            {
              id: i.id,
              siteId: i.site_id,
              kind: i.kind as ItemKind,
              x: Number(i.x),
              y: Number(i.y),
              w: Number(i.w),
              h: Number(i.h),
              rotation: Number(i.rotation),
              color: i.color ?? null,
            },
          ]
        : [],
    ),
    walls: walls.flatMap((w) => {
      const points = readPoints(w.points, 2);
      return points ? [{ id: w.id, siteId: w.site_id, points, thickness: Number(w.thickness) }] : [];
    }),
    seats: tables.reduce((n, t) => n + Number(t.seats), 0),
    marks,
    unplaced,
  };
}

export async function addZone(scope: CompanyScope, ctx: ChangeContext, input: { siteId: unknown; name: unknown }): Promise<string> {
  const siteId = await siteOf(scope, input.siteId);
  const name = tidy(input.name, 40);
  if (!name) throw new InputError("Give the zone a name of 1 to 40 characters.", "name");
  const same = (await listPlan(scope, siteId)).zones.find((z) => z.name.toLowerCase() === name.toLowerCase());
  if (same) throw new InputError("This site already has a zone with that name.", "name");
  const last = await scope
    .selectFrom("floor_zones")
    .select((eb) => eb.fn.max("sort_order").as("n"))
    .where("site_id", "=", siteId)
    .executeTakeFirst();
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "floor_zones",
    { id, site_id: siteId, name, area: null, sort_order: Number(last?.n ?? 0) + 1, archived_at: null },
    `Zone ${name}`,
  );
  return id;
}

/** Renames a zone, gives it an outline or takes the outline away; what is left out stays. False when there is no such zone. */
export async function updateZone(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { name?: unknown; area?: unknown },
): Promise<boolean> {
  const row = await scope
    .selectFrom("floor_zones")
    .select(["id", "site_id", "name"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  const out: { name?: string; area?: string | null } = {};
  if (input.name !== undefined) {
    const name = tidy(input.name, 40);
    if (!name) throw new InputError("Give the zone a name of 1 to 40 characters.", "name");
    const same = (await listPlan(scope, row.site_id)).zones.find((z) => z.name.toLowerCase() === name.toLowerCase() && z.id !== id);
    if (same) throw new InputError("This site already has a zone with that name.", "name");
    out.name = name;
  }
  if (input.area !== undefined) {
    if (input.area === null) out.area = null;
    else {
      const area = readPoints(input.area, 3);
      if (!area) throw new InputError("Give a zone an outline of 3 to 24 corners inside the room.", "area");
      out.area = JSON.stringify(area);
    }
  }
  await updateRow(scope, ctx, "floor_zones", id, out, `Zone ${out.name ?? row.name}`);
  return true;
}

/** Puts exactly these tables in the zone: the ticked ones join, the others of the zone leave. False when there is no such zone. */
export async function setZoneTables(scope: CompanyScope, ctx: ChangeContext, id: string, input: { tableIds?: unknown }): Promise<boolean> {
  const zone = await scope
    .selectFrom("floor_zones")
    .select(["id", "site_id"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!zone) return false;
  const ids = input.tableIds;
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new InputError("Choose tables of this site.", "tableIds");
  const want = new Set(ids as string[]);
  const tables = await scope
    .selectFrom("floor_tables")
    .select(["id", "name", "zone_id"])
    .where("site_id", "=", zone.site_id)
    .where("archived_at", "is", null)
    .execute();
  const known = new Set(tables.map((t) => t.id));
  for (const w of want) if (!known.has(w)) throw new InputError("Choose tables of this site.", "tableIds");
  for (const t of tables) {
    const next = want.has(t.id) ? id : t.zone_id === id ? null : t.zone_id;
    if (next !== t.zone_id) await updateRow(scope, ctx, "floor_tables", t.id, { zone_id: next }, `Table ${t.name}`);
  }
  return true;
}

/** Takes a zone away. Its tables stay on the plan, in no zone. */
export async function removeZone(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope
    .selectFrom("floor_zones")
    .select(["id", "name"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  const tables = await scope.selectFrom("floor_tables").select(["id", "name"]).where("zone_id", "=", id).execute();
  for (const t of tables) await updateRow(scope, ctx, "floor_tables", t.id, { zone_id: null }, `Table ${t.name}`);
  await deleteRow(scope, ctx, "floor_zones", id, `Zone ${row.name}`);
  return true;
}

export interface TableInput {
  siteId?: unknown;
  zoneId?: unknown;
  name?: unknown;
  seats?: unknown;
  minParty?: unknown;
  shape?: unknown;
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  combinable?: unknown;
  color?: unknown;
  /** One `[x, y]` per seat, or null to let the plan spread them. */
  chairs?: unknown;
  /** The corners, or null to go back to the plain box. */
  points?: unknown;
}

interface Checked {
  zone_id?: string | null;
  name?: string;
  seats?: number;
  min_party?: number | null;
  shape?: Shape;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  combinable?: number;
  color?: string | null;
  chairs?: string | null;
  points?: string | null;
}

/** What was sent, checked; a field left out stays out. `site` is the table's site; `now` its present values for what depends on them. */
async function check(
  scope: CompanyScope,
  site: string,
  input: TableInput,
  now: { seats: number; minParty: number | null; shape: Shape; x: number; y: number; w: number; h: number; id?: string },
): Promise<Checked> {
  const out: Checked = {};
  if (input.name !== undefined) {
    const name = tidy(input.name, 20);
    if (!name) throw new InputError("Give the table a name of 1 to 20 characters.", "name");
    out.name = name;
    const same = (await listPlan(scope, site)).tables.find((t) => t.name.toLowerCase() === name.toLowerCase() && t.id !== now.id);
    if (same) throw new InputError("This site already has a table with that name.", "name");
  }
  if (input.zoneId !== undefined) {
    if (input.zoneId === null || input.zoneId === "") out.zone_id = null;
    else {
      const zone =
        typeof input.zoneId === "string"
          ? await scope
              .selectFrom("floor_zones")
              .select("id")
              .where("id", "=", input.zoneId)
              .where("site_id", "=", site)
              .where("archived_at", "is", null)
              .executeTakeFirst()
          : undefined;
      if (!zone) throw new InputError("Choose a zone of this site, or none.", "zoneId");
      out.zone_id = zone.id;
    }
  }
  if (input.seats !== undefined) out.seats = whole(input.seats, 1, SEATS_MAX, "A table has 1 to 200 seats.", "seats");
  if (input.minParty !== undefined) {
    out.min_party =
      input.minParty === null || input.minParty === ""
        ? null
        : whole(input.minParty, 1, SEATS_MAX, "Say the smallest party as a whole number.", "minParty");
  }
  const seats = out.seats ?? now.seats;
  const smallest = out.min_party !== undefined ? out.min_party : now.minParty;
  if (smallest !== null && smallest > seats) throw new InputError("The smallest party can't be more than the seats.", "minParty");
  if (input.shape !== undefined) {
    if (typeof input.shape !== "string" || !(SHAPES as readonly string[]).includes(input.shape))
      throw new InputError("Choose round, square or rectangle.", "shape");
    out.shape = input.shape as Shape;
  }
  if (input.combinable !== undefined) out.combinable = input.combinable === false || input.combinable === 0 ? 0 : 1;
  if (input.color !== undefined) out.color = colourOf(input.color);
  if (input.chairs !== undefined)
    out.chairs = input.chairs === null ? null : JSON.stringify(chairsOf(input.chairs, out.seats ?? now.seats));
  for (const k of ["x", "y", "w", "h"] as const) {
    if (input[k] === undefined) continue;
    const small = k === "w" || k === "h" ? SIZE_MIN : 0;
    out[k] = whole(input[k], small, ROOM, "Place the table inside the room.", k);
  }
  if (input.points !== undefined) {
    if (input.points === null) out.points = null;
    else {
      const points = readPoints(input.points, 3);
      if (!points) throw new InputError("Give a table 3 to 24 corners inside the room.", "points");
      const box = boxOf(points);
      if (box.w < SIZE_MIN || box.h < SIZE_MIN) throw new InputError("Make the table a little larger.", "points");
      if ((out.shape ?? now.shape) === "round")
        throw new InputError("A round table has no corners. Make it square or rectangle first.", "points");
      out.points = JSON.stringify(points);
      Object.assign(out, box);
    }
  }
  if (out.shape === "round") out.points = null;
  const x = out.x ?? now.x;
  const y = out.y ?? now.y;
  const w = out.w ?? now.w;
  const h = out.h ?? now.h;
  if (x + w > ROOM) throw new InputError("Place the table inside the room.", "x");
  if (y + h > ROOM) throw new InputError("Place the table inside the room.", "y");
  return out;
}

const CHAIRS_MAX = 200;
/** One `[x, y]` per seat, each a fraction of the table's box from -1 to 2, kept to three decimals; anything else is refused. */
function chairsOf(raw: unknown, seats: number): [number, number][] {
  const bad = new InputError("Give each seat a place beside the table.", "chairs");
  if (!Array.isArray(raw) || raw.length !== seats || raw.length > CHAIRS_MAX) throw bad;
  return raw.map((p): [number, number] => {
    if (!Array.isArray(p) || p.length !== 2) throw bad;
    const [x, y] = p as unknown[];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) throw bad;
    if (x < -1 || x > 2 || y < -1 || y > 2) throw bad;
    return [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
  });
}
/** What is stored, read back; null when there is none or it does not read. */
function readChairs(stored: string | null): [number, number][] | null {
  if (stored == null) return null;
  try {
    const list: unknown = JSON.parse(stored);
    return Array.isArray(list) ? chairsOf(list, list.length) : null;
  } catch {
    return null;
  }
}

/** A colour as a colour picker gives it, `#rrggbb` (capitals and `#rgb` are made plain); null or an empty text clears it. */
function colourOf(raw: unknown): string | null {
  if (raw === null || raw === "") return null;
  if (typeof raw === "string") {
    const t = raw.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(t)) return t;
    if (/^#[0-9a-f]{3}$/.test(t)) return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`;
  }
  throw new InputError("Choose a colour from the picker.", "color");
}

const clampRoom = (n: number) => Math.max(0, Math.min(ROOM, n));

/** The first free place on a grid of five tables a row, for a table added without one. */
function freeSpot(taken: readonly FloorTable[]): { x: number; y: number } {
  const n = taken.length;
  for (let i = n; i < n + 25; i++) {
    const spot = { x: 20 + (i % 5) * 190, y: 20 + (Math.floor(i / 5) % 5) * 190 };
    if (!taken.some((t) => t.x === spot.x && t.y === spot.y)) return spot;
  }
  return { x: 20, y: 20 };
}

export async function addTable(scope: CompanyScope, ctx: ChangeContext, input: TableInput): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  if (input.name === undefined) throw new InputError("Give the table a name of 1 to 20 characters.", "name");
  if (input.seats === undefined) throw new InputError("A table has 1 to 200 seats.", "seats");
  const plan = await listPlan(scope, site);
  const shape = input.shape ?? "square";
  const spot = freeSpot(plan.tables);
  const size = shape === "rect" ? { w: 190, h: 110 } : { w: 130, h: 130 };
  const placed = {
    x: input.x === undefined ? spot.x : input.x,
    y: input.y === undefined ? spot.y : input.y,
    w: input.w === undefined ? size.w : input.w,
    h: input.h === undefined ? size.h : input.h,
  };
  const c = await check(
    scope,
    site,
    { ...input, ...placed, shape },
    { seats: 0, minParty: null, shape: shape as Shape, x: 0, y: 0, w: size.w, h: size.h },
  );
  const id = crypto.randomUUID();
  const order = plan.tables.length ? Math.max(...plan.tables.map((_, i) => i)) + 1 : 0;
  await createRow(
    scope,
    ctx,
    "floor_tables",
    {
      id,
      site_id: site,
      zone_id: c.zone_id ?? null,
      name: c.name!,
      seats: c.seats!,
      min_party: c.min_party ?? null,
      shape: c.shape!,
      x: c.x!,
      y: c.y!,
      w: c.w!,
      h: c.h!,
      combinable: c.combinable ?? 1,
      color: c.color ?? null,
      chairs: c.chairs ?? null,
      points: c.points ?? null,
      sort_order: order,
      archived_at: null,
    },
    `Table ${c.name}`,
  );
  return id;
}

/** Changes what was sent and leaves the rest. False when there is no such table. */
export async function updateTable(scope: CompanyScope, ctx: ChangeContext, id: string, input: TableInput): Promise<boolean> {
  const row = await scope.selectFrom("floor_tables").selectAll().where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
  if (!row) return false;
  const c = await check(scope, row.site_id, input, {
    seats: Number(row.seats),
    minParty: row.min_party == null ? null : Number(row.min_party),
    shape: row.shape,
    x: Number(row.x),
    y: Number(row.y),
    w: Number(row.w),
    h: Number(row.h),
    id,
  });
  // A new number of seats without new places for the chairs lets the plan spread them again.
  if (c.seats !== undefined && c.seats !== Number(row.seats) && c.chairs === undefined && row.chairs != null) c.chairs = null;
  // A table with corners that is moved or resized takes its corners along, in proportion to its box.
  const old = row.points == null ? null : readPoints(row.points, 3);
  if (old && c.points === undefined && (c.x !== undefined || c.y !== undefined || c.w !== undefined || c.h !== undefined)) {
    const from = boxOf(old);
    const to = { x: c.x ?? Number(row.x), y: c.y ?? Number(row.y), w: c.w ?? Number(row.w), h: c.h ?? Number(row.h) };
    const at = (v: number, f: number, fs: number, t: number, ts: number) => (fs === 0 ? t : Math.round(t + ((v - f) / fs) * ts));
    c.points = JSON.stringify(
      old.map((p): Point => [clampRoom(at(p[0], from.x, from.w, to.x, to.w)), clampRoom(at(p[1], from.y, from.h, to.y, to.h))]),
    );
    Object.assign(c, boxOf(JSON.parse(c.points) as Point[]));
  }
  await updateRow(scope, ctx, "floor_tables", id, c, `Table ${c.name ?? row.name}`);
  return true;
}

/** Takes a table off the plan. */
export async function removeTable(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope
    .selectFrom("floor_tables")
    .select(["id", "name"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  await deleteRow(scope, ctx, "floor_tables", id, `Table ${row.name}`);
  return true;
}

export interface WallInput {
  siteId?: unknown;
  room?: unknown;
  points?: unknown;
  thickness?: unknown;
}

export async function addWall(scope: CompanyScope, ctx: ChangeContext, input: WallInput): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  const points = readPoints(input.points, 2);
  if (!points) throw new InputError("Give a wall 2 to 24 points inside the room.", "points");
  const thickness =
    input.thickness === undefined ? 12 : whole(input.thickness, THICKNESS_MIN, THICKNESS_MAX, "Make the wall 4 to 60 thick.", "thickness");
  const last = await scope
    .selectFrom("floor_walls")
    .select((eb) => eb.fn.max("sort_order").as("n"))
    .where("site_id", "=", site)
    .executeTakeFirst();
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "floor_walls",
    {
      id,
      site_id: site,
      room: roomOf(input.room),
      points: JSON.stringify(points),
      thickness,
      sort_order: Number(last?.n ?? 0) + 1,
      archived_at: null,
    },
    "Wall",
  );
  return id;
}

/** Changes what was sent and leaves the rest. False when there is no such wall. */
export async function updateWall(scope: CompanyScope, ctx: ChangeContext, id: string, input: WallInput): Promise<boolean> {
  const row = await scope.selectFrom("floor_walls").select("id").where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
  if (!row) return false;
  const out: { points?: string; thickness?: number } = {};
  if (input.points !== undefined) {
    const points = readPoints(input.points, 2);
    if (!points) throw new InputError("Give a wall 2 to 24 points inside the room.", "points");
    out.points = JSON.stringify(points);
  }
  if (input.thickness !== undefined)
    out.thickness = whole(input.thickness, THICKNESS_MIN, THICKNESS_MAX, "Make the wall 4 to 60 thick.", "thickness");
  await updateRow(scope, ctx, "floor_walls", id, out, "Wall");
  return true;
}

/** Takes a wall off the plan. */
export async function removeWall(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope.selectFrom("floor_walls").select("id").where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
  if (!row) return false;
  await deleteRow(scope, ctx, "floor_walls", id, "Wall");
  return true;
}

export interface ItemInput {
  siteId?: unknown;
  room?: unknown;
  kind?: unknown;
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  rotation?: unknown;
  color?: unknown;
}

/** What was sent about a piece of furniture, checked; `now` is what it has now (or its starting size). */
function checkItem(input: ItemInput, now: { x: number; y: number; w: number; h: number }) {
  const out: { x?: number; y?: number; w?: number; h?: number; rotation?: number; color?: string | null } = {};
  if (input.color !== undefined) out.color = colourOf(input.color);
  for (const k of ["x", "y"] as const)
    if (input[k] !== undefined)
      out[k] = whole(input[k], 0, ROOM, "That would stick out of the room. Move it inside the room, or make it smaller.", k);
  for (const k of ["w", "h"] as const)
    if (input[k] !== undefined)
      out[k] = whole(input[k], SIZE_MIN, ROOM, "That would stick out of the room. Move it inside the room, or make it smaller.", k);
  if (input.rotation !== undefined) out.rotation = whole(input.rotation, 0, 359, "Turn the furniture by 0 to 359 degrees.", "rotation");
  if ((out.x ?? now.x) + (out.w ?? now.w) > ROOM)
    throw new InputError("That would stick out of the room. Move it inside the room, or make it smaller.", "x");
  if ((out.y ?? now.y) + (out.h ?? now.h) > ROOM)
    throw new InputError("That would stick out of the room. Move it inside the room, or make it smaller.", "y");
  return out;
}

export async function addItem(scope: CompanyScope, ctx: ChangeContext, input: ItemInput): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  const room = roomOf(input.room);
  if (typeof input.kind !== "string" || !ROOM_KINDS[room].includes(input.kind as ItemKind))
    throw new InputError("Choose what to add.", "kind");
  const size = ITEM_KINDS[input.kind as ItemKind];
  const count = (await listPlan(scope, site, room)).items.length;
  // New pieces go along the bottom edge, row by row upwards, and always wholly inside the room (stairs are tall, a bar is wide).
  const at = {
    x: Math.max(0, Math.min(40 + (count % 8) * 110, ROOM - size.w)),
    y: Math.max(0, Math.min(900 - Math.floor(count / 8) * 100, ROOM - size.h)),
  };
  const c = checkItem(
    { x: at.x, y: at.y, w: size.w, h: size.h, ...input, siteId: undefined, kind: undefined, room: undefined },
    { x: 0, y: 0, ...size },
  );
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "floor_items",
    {
      id,
      site_id: site,
      room,
      kind: input.kind,
      x: c.x ?? at.x,
      y: c.y ?? at.y,
      w: c.w ?? size.w,
      h: c.h ?? size.h,
      rotation: c.rotation ?? 0,
      color: c.color ?? null,
      sort_order: count + 1,
      archived_at: null,
    },
    `Furniture ${input.kind}`,
  );
  return id;
}

/** Changes what was sent and leaves the rest. False when there is no such piece. */
export async function updateItem(scope: CompanyScope, ctx: ChangeContext, id: string, input: ItemInput): Promise<boolean> {
  const row = await scope.selectFrom("floor_items").selectAll().where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
  if (!row) return false;
  const c = checkItem(input, { x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h) });
  await updateRow(scope, ctx, "floor_items", id, c, `Furniture ${row.kind}`);
  return true;
}

/** Takes a piece of furniture off the plan. */
export async function removeItem(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope
    .selectFrom("floor_items")
    .select(["id", "kind"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  await deleteRow(scope, ctx, "floor_items", id, `Furniture ${row.kind}`);
  return true;
}

/** The default size of a mark, in thousandths of the room. */
const MARK_SIZE = { station: { w: 160, h: 90 }, storage: { w: 110, h: 80 } } as const;

/** What a mark stands for, from the station or stock location it names. */
async function listMarks(scope: CompanyScope, siteId: string | null): Promise<{ marks: Mark[]; unplaced: Unplaced[] }> {
  let mq = scope.selectFrom("floor_marks").selectAll().where("archived_at", "is", null);
  let sq = scope.selectFrom("stations").select(["id", "site_id", "name"]).where("archived_at", "is", null);
  let lq = scope.selectFrom("stock_locations").select(["id", "site_id", "name"]).where("archived_at", "is", null);
  if (siteId) {
    mq = mq.where("site_id", "=", siteId);
    sq = sq.where("site_id", "=", siteId);
    lq = lq.where("site_id", "=", siteId);
  }
  const rows = await mq.orderBy("id").execute();
  const stations = await sq.orderBy("sort_order").orderBy("name").execute();
  const locations = await lq.orderBy("position").orderBy("name").execute();
  const stationName = new Map(stations.map((r) => [r.id, r.name]));
  const locationName = new Map(locations.map((r) => [r.id, r.name]));
  const marks: Mark[] = rows.flatMap((m) => {
    const name = m.station_id ? stationName.get(m.station_id) : m.location_id ? locationName.get(m.location_id) : undefined;
    // A mark whose station or place is gone or archived has nothing to show.
    if (name === undefined) return [];
    return [
      {
        id: m.id,
        siteId: m.site_id,
        kind: m.station_id ? ("station" as const) : ("storage" as const),
        stationId: m.station_id,
        locationId: m.location_id,
        name,
        x: Number(m.x),
        y: Number(m.y),
        w: Number(m.w),
        h: Number(m.h),
        rotation: Number(m.rotation),
      },
    ];
  });
  // Stations first, then storage places, each by name: the same order every time, whatever the ids are.
  marks.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "station" ? -1 : 1));
  const placedStations = new Set(marks.map((m) => m.stationId));
  const placedLocations = new Set(marks.map((m) => m.locationId));
  const unplaced: Unplaced[] = [
    ...stations.filter((r) => !placedStations.has(r.id)).map((r) => ({ kind: "station" as const, id: r.id, name: r.name })),
    ...locations.filter((r) => !placedLocations.has(r.id)).map((r) => ({ kind: "storage" as const, id: r.id, name: r.name })),
  ];
  return { marks, unplaced };
}

export interface MarkInput {
  siteId?: unknown;
  stationId?: unknown;
  locationId?: unknown;
  x?: unknown;
  y?: unknown;
  w?: unknown;
  h?: unknown;
  rotation?: unknown;
}

function checkMark(input: MarkInput, now: { x: number; y: number; w: number; h: number }) {
  const out: { x?: number; y?: number; w?: number; h?: number; rotation?: number } = {};
  for (const k of ["x", "y"] as const) if (input[k] !== undefined) out[k] = whole(input[k], 0, ROOM, "Place it inside the room.", k);
  for (const k of ["w", "h"] as const) if (input[k] !== undefined) out[k] = whole(input[k], SIZE_MIN, ROOM, "Place it inside the room.", k);
  if (input.rotation !== undefined) out.rotation = whole(input.rotation, 0, 359, "Turn it by 0 to 359 degrees.", "rotation");
  if ((out.x ?? now.x) + (out.w ?? now.w) > ROOM) throw new InputError("Place it inside the room.", "x");
  if ((out.y ?? now.y) + (out.h ?? now.h) > ROOM) throw new InputError("Place it inside the room.", "y");
  return out;
}

/** Puts a station or a stock location of the site on the kitchen plan, on the first free spot unless a place is given. */
export async function placeMark(scope: CompanyScope, ctx: ChangeContext, input: MarkInput): Promise<string> {
  const site = await siteOf(scope, input.siteId);
  const hasStation = typeof input.stationId === "string" && input.stationId !== "";
  const hasLocation = typeof input.locationId === "string" && input.locationId !== "";
  if (hasStation === hasLocation) throw new InputError("Choose one station or one storage place.", "stationId");
  let name: string;
  if (hasStation) {
    const row = await scope
      .selectFrom("stations")
      .select("name")
      .where("id", "=", input.stationId as string)
      .where("site_id", "=", site)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!row) throw new InputError("That station is not at this site.", "stationId");
    name = row.name;
  } else {
    const row = await scope
      .selectFrom("stock_locations")
      .select("name")
      .where("id", "=", input.locationId as string)
      .where("site_id", "=", site)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!row) throw new InputError("That storage place is not at this site.", "locationId");
    name = row.name;
  }
  const taken = await scope
    .selectFrom("floor_marks")
    .select("id")
    .where("site_id", "=", site)
    .where(hasStation ? "station_id" : "location_id", "=", (hasStation ? input.stationId : input.locationId) as string)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (taken) throw new InputError("That one is already on the plan.", hasStation ? "stationId" : "locationId");
  const size = MARK_SIZE[hasStation ? "station" : "storage"];
  const count = (await scope.selectFrom("floor_marks").select("id").where("site_id", "=", site).execute()).length;
  const at = { x: 40 + (count % 5) * 180, y: 40 + Math.floor(count / 5) * 120 };
  const c = checkMark({ x: at.x, y: at.y, w: size.w, h: size.h, ...input }, { x: 0, y: 0, ...size });
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "floor_marks",
    {
      id,
      site_id: site,
      station_id: hasStation ? (input.stationId as string) : null,
      location_id: hasLocation ? (input.locationId as string) : null,
      x: c.x ?? at.x,
      y: c.y ?? at.y,
      w: c.w ?? size.w,
      h: c.h ?? size.h,
      rotation: c.rotation ?? 0,
      archived_at: null,
    },
    `On the kitchen plan: ${name}`,
  );
  return id;
}

/** Moves, resizes or turns a mark. False when there is no such mark. */
export async function updateMark(scope: CompanyScope, ctx: ChangeContext, id: string, input: MarkInput): Promise<boolean> {
  const row = await scope.selectFrom("floor_marks").selectAll().where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
  if (!row) return false;
  const c = checkMark(input, { x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h) });
  await updateRow(scope, ctx, "floor_marks", id, c, "Kitchen plan");
  return true;
}

/** Takes a station or a stock location off the plan (the station or place itself stays). */
export async function removeMark(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope.selectFrom("floor_marks").select("id").where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
  if (!row) return false;
  await deleteRow(scope, ctx, "floor_marks", id, "Kitchen plan");
  return true;
}
