import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";

/**
 * The floor plan (ADR 0036): per site, zones (a terrace, a bar, the main room) and tables with their seats. One table model for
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
}
export type Point = [number, number];
/** A wall or a division: a line through two or more points, `thickness` in thousandths of the room. Not bookable. */
export interface Wall {
  id: string;
  siteId: string;
  points: Point[];
  thickness: number;
}
export interface Plan {
  zones: Zone[];
  tables: FloorTable[];
  walls: Wall[];
  /** Every seat on the plan. */
  seats: number;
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

async function siteOf(scope: CompanyScope, siteId: unknown): Promise<string> {
  const site =
    typeof siteId === "string" ? await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst() : undefined;
  if (!site) throw new InputError("Choose the site.", "siteId");
  return site.id;
}

/** The zones and tables of one site (or of every site), in their order. */
export async function listPlan(scope: CompanyScope, siteId?: string | null): Promise<Plan> {
  let zq = scope.selectFrom("floor_zones").selectAll().where("archived_at", "is", null);
  let tq = scope.selectFrom("floor_tables").selectAll().where("archived_at", "is", null);
  let wq = scope.selectFrom("floor_walls").selectAll().where("archived_at", "is", null);
  if (siteId) {
    zq = zq.where("site_id", "=", siteId);
    tq = tq.where("site_id", "=", siteId);
    wq = wq.where("site_id", "=", siteId);
  }
  const walls = await wq.orderBy("sort_order").orderBy("id").execute();
  const zones = await zq.orderBy("sort_order").orderBy("name").execute();
  const tables = await tq.orderBy("sort_order").orderBy("name").execute();
  const count = new Map<string, number>();
  for (const t of tables) if (t.zone_id) count.set(t.zone_id, (count.get(t.zone_id) ?? 0) + 1);
  return {
    zones: zones.map((z) => ({ id: z.id, siteId: z.site_id, name: z.name, tables: count.get(z.id) ?? 0 })),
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
    })),
    walls: walls.flatMap((w) => {
      const points = readPoints(w.points, 2);
      return points ? [{ id: w.id, siteId: w.site_id, points, thickness: Number(w.thickness) }] : [];
    }),
    seats: tables.reduce((n, t) => n + Number(t.seats), 0),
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
    { id, site_id: siteId, name, sort_order: Number(last?.n ?? 0) + 1, archived_at: null },
    `Zone ${name}`,
  );
  return id;
}

export async function renameZone(scope: CompanyScope, ctx: ChangeContext, id: string, input: { name: unknown }): Promise<boolean> {
  const row = await scope
    .selectFrom("floor_zones")
    .select(["id", "site_id"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) return false;
  const name = tidy(input.name, 40);
  if (!name) throw new InputError("Give the zone a name of 1 to 40 characters.", "name");
  const same = (await listPlan(scope, row.site_id)).zones.find((z) => z.name.toLowerCase() === name.toLowerCase() && z.id !== id);
  if (same) throw new InputError("This site already has a zone with that name.", "name");
  await updateRow(scope, ctx, "floor_zones", id, { name }, `Zone ${name}`);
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
    { id, site_id: site, points: JSON.stringify(points), thickness, sort_order: Number(last?.n ?? 0) + 1, archived_at: null },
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
