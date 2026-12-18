import { InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import {
  addItem,
  addTable,
  addWall,
  listPlan,
  removeItem,
  removeWall,
  roomOf,
  ROOM,
  ROOM_KINDS,
  SEATS_MAX,
  SIZE_MIN,
  ITEM_KINDS,
  SHAPES,
  type ItemKind,
  type Point,
  type Room,
  type Shape,
} from "./plan.ts";

/**
 * A draft plan read from photos of a room (plan doc "Kitchen floor plan from photos"): the outline of the room and where its doors and
 * windows are, in metres and as a reading of pictures, so only ever a draft. Nothing here talks to a database until `keepDraft`, and
 * nothing here knows where the reading came from: the model's answer goes through `readingFrom` and is checked like any other input.
 */
export interface Corner {
  x: number;
  y: number;
}
export type OpeningKind = "door" | "window";
export const OPENING_KINDS: readonly OpeningKind[] = ["door", "window"];
export interface Opening {
  kind: OpeningKind;
  /** Which wall: the line from corner `wall` to the next corner (the last one goes back to the first). */
  wall: number;
  /** Metres from corner `wall` to the middle of the opening. */
  along: number;
  /** Metres across. */
  width: number;
}
/** What stands in the room besides doors and windows, as the reader saw it: the middle in the same metres as the outline. */
export interface Piece {
  kind: ItemKind;
  x: number;
  y: number;
  /** Metres along the piece's own length and across it, before it is turned. */
  width: number;
  depth: number;
  /** Degrees, 0 to 359, 0 = its length runs east to west. */
  rotation: number;
}
/** A table of the dining room: east-west and north-south extents as seen from above (a table has no turn of its own). */
export interface TablePiece {
  shape: Shape;
  x: number;
  y: number;
  width: number;
  depth: number;
  seats: number;
}
export interface Reading {
  /** The corners of the room as seen from above, in metres, in order round the room. */
  outline: Corner[];
  openings: Opening[];
  pieces: Piece[];
  tables: TablePiece[];
  confidence: "low" | "medium" | "high";
  /** What the reader was not sure about, in its own words (shown, never acted on). */
  notes: string;
}
/** What the draft is made of, in thousandths of the room: ready for `keepDraft`, and drawn by the screen as it is. */
export interface Draft {
  walls: { points: Point[]; thickness: number }[];
  items: { kind: OpeningKind; x: number; y: number; w: number; h: number; rotation: number }[];
  /** Furniture and equipment, ready for `addItem`. */
  pieces: { kind: ItemKind; x: number; y: number; w: number; h: number; rotation: number }[];
  /** Tables of the dining room, ready for `addTable` (the names are made when they are kept). */
  tables: { shape: Shape; seats: number; x: number; y: number; w: number; h: number }[];
  /** Each wall's length in metres, after the scale, in the order of the outline. */
  lengths: number[];
  /** How many metres the whole plan square stands for. */
  metresAcross: number;
  /** True when the person gave a length; false while it is the reader's own guess. */
  scaled: boolean;
}

export const CORNERS_MIN = 3;
/** One wall line holds 24 points and ends where it began, so a room has 23 corners at most. */
export const CORNERS_MAX = 23;
const WALL_MIN_M = 0.3;
const SPAN_MAX_M = 200;
const AREA_MIN_M2 = 1;
const OPENINGS_MAX = 40;
export const PIECES_MAX = 60;
/** Space left round the room so that its outer walls are not on the edge of the plan. */
const MARGIN = 100;
const WALL_THICKNESS = 12;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const tidyNote = (v: unknown) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 400)
    : "";

/** Whether two walls that do not share a corner cross each other: a shape that is not a room. */
function crosses(pts: readonly Corner[]): boolean {
  const n = pts.length;
  const side = (a: Corner, b: Corner, c: Corner) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      const c = pts[j]!;
      const d = pts[(j + 1) % n]!;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** The model's answer (JSON, perhaps with words round it) as a reading. Throws an `InputError` when no room can be made of it. */
export function readingFrom(input: unknown, roomRaw?: unknown): Reading {
  const room: Room | null = roomRaw === undefined ? null : roomOf(roomRaw);
  let j: unknown = input;
  if (typeof input === "string") {
    const m = /\{[\s\S]*\}/.exec(input);
    try {
      j = JSON.parse(m ? m[0] : input);
    } catch {
      throw new InputError("The photos could not be read as a room. Try again, with photos that show the walls and corners clearly.");
    }
  }
  const o = j && typeof j === "object" ? (j as Record<string, unknown>) : {};
  const raw = Array.isArray(o.outline) ? o.outline : [];
  const outline: Corner[] = [];
  for (const c of raw.slice(0, CORNERS_MAX + 1)) {
    const x = num((c as Record<string, unknown> | null)?.x);
    const y = num((c as Record<string, unknown> | null)?.y);
    if (x === null || y === null || Math.abs(x) > SPAN_MAX_M || Math.abs(y) > SPAN_MAX_M) continue;
    const last = outline[outline.length - 1];
    // A corner on top of the one before it is the same corner.
    if (last && Math.hypot(last.x - x, last.y - y) < WALL_MIN_M) continue;
    outline.push({ x, y });
  }
  // A closing corner that repeats the first one is the same corner too.
  const first = outline[0];
  const end = outline[outline.length - 1];
  if (first && end && outline.length > 1 && Math.hypot(first.x - end.x, first.y - end.y) < WALL_MIN_M) outline.pop();
  if (outline.length < CORNERS_MIN || outline.length > CORNERS_MAX) {
    throw new InputError("The photos did not show enough of the room to draw its walls. Add photos from the corners and try again.");
  }
  let area = 0;
  outline.forEach((c, i) => {
    const d = outline[(i + 1) % outline.length]!;
    area += c.x * d.y - d.x * c.y;
  });
  if (Math.abs(area) / 2 < AREA_MIN_M2)
    throw new InputError("The photos did not show a room that could be drawn. Try again with more photos.");

  const openings: Opening[] = [];
  const list = Array.isArray(o.openings) ? o.openings : [];
  for (const raw2 of list.slice(0, OPENINGS_MAX)) {
    const p = (raw2 && typeof raw2 === "object" ? raw2 : {}) as Record<string, unknown>;
    const kind = OPENING_KINDS.find((k) => k === p.kind);
    const wall = num(p.wall);
    const along = num(p.along);
    const width = num(p.width);
    if (!kind || wall === null || !Number.isInteger(wall) || wall < 0 || wall >= outline.length) continue;
    if (along === null || width === null || width < 0.3) continue;
    const a = outline[wall]!;
    const b = outline[(wall + 1) % outline.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const w = Math.min(width, 4, len);
    openings.push({ kind, wall, along: Math.min(Math.max(along, w / 2), len - w / 2), width: w });
  }
  // Furniture and equipment: only what belongs in this room's plan (no room named = every kind), never a door or a window.
  const pieces: Piece[] = [];
  for (const raw3 of (Array.isArray(o.pieces) ? o.pieces : []).slice(0, PIECES_MAX)) {
    const p = (raw3 && typeof raw3 === "object" ? raw3 : {}) as Record<string, unknown>;
    const kind = (Object.keys(ITEM_KINDS) as ItemKind[]).find((k) => k === p.kind);
    if (!kind || kind === "door" || kind === "window" || (room && !ROOM_KINDS[room].includes(kind))) continue;
    const x = num(p.x);
    const y = num(p.y);
    const width = num(p.width);
    const depth = num(p.depth);
    if (x === null || y === null || width === null || depth === null || Math.abs(x) > SPAN_MAX_M || Math.abs(y) > SPAN_MAX_M) continue;
    if (width < 0.1 || depth < 0.1 || width > 30 || depth > 30) continue;
    const turn = num(p.rotation) ?? 0;
    pieces.push({ kind, x, y, width, depth, rotation: ((Math.round(turn) % 360) + 360) % 360 });
  }
  const tables: TablePiece[] = [];
  for (const raw4 of room === "kitchen" ? [] : (Array.isArray(o.tables) ? o.tables : []).slice(0, PIECES_MAX)) {
    const p = (raw4 && typeof raw4 === "object" ? raw4 : {}) as Record<string, unknown>;
    const x = num(p.x);
    const y = num(p.y);
    const width = num(p.width);
    const depth = num(p.depth);
    const seats = num(p.seats);
    if (x === null || y === null || width === null || depth === null || Math.abs(x) > SPAN_MAX_M || Math.abs(y) > SPAN_MAX_M) continue;
    if (width < 0.3 || depth < 0.3 || width > 10 || depth > 10) continue;
    const shape = SHAPES.find((sh) => sh === p.shape) ?? "rect";
    tables.push({ shape, x, y, width, depth, seats: Math.min(Math.max(Math.round(seats ?? 2), 1), SEATS_MAX) });
  }
  let notes = tidyNote(o.notes);
  if (crosses(outline)) notes = `${notes} Some walls cross each other, so a corner is probably out of place. Check the shape.`.trim();
  const confidence = o.confidence === "high" || o.confidence === "medium" ? o.confidence : "low";
  return { outline, openings, pieces, tables, confidence, notes };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
export interface Anchor {
  /** Which wall of the outline the person measured. */
  wall: number;
  /** Its real length in metres. */
  metres: number;
}
function readAnchor(raw: unknown, reading: Reading): Anchor | null {
  if (raw === undefined || raw === null) return null;
  const o = (typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const wall = num(o.wall);
  const metres = num(o.metres);
  if (wall === null || !Number.isInteger(wall) || wall < 0 || wall >= reading.outline.length)
    throw new InputError("Choose which wall you measured.", "wall");
  if (metres === null || metres < 0.3 || metres > SPAN_MAX_M)
    throw new InputError("Type the length of that wall in metres, 0.3 or more.", "metres");
  return { wall, metres };
}

/**
 * Turns a reading into the plan's own measures. One typed length sets the scale of the whole drawing (the reader's metres are only a
 * guess); the room is then fitted into the square of the plan, kept in proportion and centred.
 */
export function fitDraft(reading: Reading, anchorRaw?: unknown): Draft {
  const anchor = readAnchor(anchorRaw, reading);
  const n = reading.outline.length;
  const length = (i: number) => {
    const a = reading.outline[i]!;
    const b = reading.outline[(i + 1) % n]!;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };
  const k = anchor ? anchor.metres / length(anchor.wall) : 1;
  const pts = reading.outline.map((c) => ({ x: c.x * k, y: c.y * k }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const room = ROOM - 2 * MARGIN;
  // Metres to plan units.
  const s = room / Math.max(spanX, spanY, 0.5);
  const offX = MARGIN + (room - spanX * s) / 2;
  const offY = MARGIN + (room - spanY * s) / 2;
  const at = (p: { x: number; y: number }): Point => [Math.round(offX + (p.x - minX) * s), Math.round(offY + (p.y - minY) * s)];
  const ring = [...pts.map(at), at(pts[0]!)];
  const items: Draft["items"] = [];
  for (const op of reading.openings) {
    const a = pts[op.wall]!;
    const b = pts[(op.wall + 1) % n]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const width = Math.min(op.width * k, len);
    const along = Math.min(Math.max(op.along * k, width / 2), len - width / 2);
    const cx = offX + (a.x + ((b.x - a.x) * along) / len - minX) * s;
    const cy = offY + (a.y + ((b.y - a.y) * along) / len - minY) * s;
    const h = ITEM_KINDS[op.kind].h;
    // The plan keeps a piece's box (before it is turned) inside the room, so a wide opening near the edge is made narrower, not moved.
    const w = Math.max(SIZE_MIN, Math.min(Math.round(width * s), Math.floor(2 * Math.min(cx, ROOM - cx))));
    let rotation = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
    rotation = ((rotation % 180) + 180) % 180;
    items.push({
      kind: op.kind,
      x: Math.min(Math.max(Math.round(cx - w / 2), 0), ROOM - w),
      y: Math.min(Math.max(Math.round(cy - h / 2), 0), ROOM - h),
      w,
      h,
      rotation,
    });
  }
  // Furniture, equipment and tables: the middle is mapped like a corner, the size by the same scale, and the box is kept inside the room.
  const place = (c: { x: number; y: number }, width: number, depth: number) => {
    const w = Math.max(SIZE_MIN, Math.min(ROOM, Math.round(width * k * s)));
    const h = Math.max(SIZE_MIN, Math.min(ROOM, Math.round(depth * k * s)));
    const cx = offX + (c.x * k - minX) * s;
    const cy = offY + (c.y * k - minY) * s;
    return {
      x: Math.min(Math.max(Math.round(cx - w / 2), 0), ROOM - w),
      y: Math.min(Math.max(Math.round(cy - h / 2), 0), ROOM - h),
      w,
      h,
    };
  };
  const pieces = reading.pieces.map((p) => ({ kind: p.kind, ...place(p, p.width, p.depth), rotation: p.rotation % 360 }));
  const tables = reading.tables.map((t) => ({ shape: t.shape, seats: t.seats, ...place(t, t.width, t.depth) }));
  return {
    walls: [{ points: ring, thickness: WALL_THICKNESS }],
    items,
    pieces,
    tables,
    lengths: reading.outline.map((_, i) => round1(length(i) * k)),
    metresAcross: round1(ROOM / s),
    scaled: anchor !== null,
  };
}

export interface KeepInput {
  siteId?: unknown;
  room?: unknown;
  reading?: unknown;
  anchor?: unknown;
  replace?: unknown;
  /** True = also add the furniture, equipment and tables of the draft (never taking away what is on the plan). */
  things?: unknown;
}
/** Writes a draft to the plan: its walls, doors and windows, in one save so that one Undo takes it all back. */
export async function keepDraft(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: KeepInput,
): Promise<{ walls: number; doors: number; windows: number; pieces: number; tables: number }> {
  const reading = readingFrom(input.reading, input.room);
  const draft = fitDraft(reading, input.anchor);
  if (typeof input.siteId !== "string" || !input.siteId) throw new InputError("Choose the site.", "siteId");
  const now = await listPlan(scope, input.siteId, input.room);
  const oldItems = now.items.filter((i) => i.kind === "door" || i.kind === "window");
  if (input.replace !== undefined && typeof input.replace !== "boolean")
    throw new InputError("Say whether to replace what is on the plan.", "replace");
  if ((now.walls.length > 0 || oldItems.length > 0) && input.replace !== true) {
    throw new InputError("The plan already has walls, doors or windows. Choose to replace them, or throw the draft away.", "replace");
  }
  for (const w of now.walls) await removeWall(scope, ctx, w.id);
  for (const i of oldItems) await removeItem(scope, ctx, i.id);
  for (const w of draft.walls)
    await addWall(scope, ctx, { siteId: input.siteId, room: input.room, points: w.points, thickness: w.thickness });
  for (const i of draft.items) await addItem(scope, ctx, { siteId: input.siteId, room: input.room, ...i });
  if (input.things !== undefined && typeof input.things !== "boolean")
    throw new InputError("Say whether to add the furniture and tables.", "things");
  let pieces = 0;
  let tables = 0;
  if (input.things === true) {
    for (const i of draft.pieces) {
      await addItem(scope, ctx, { siteId: input.siteId, room: input.room, ...i });
      pieces++;
    }
    // Tables are named T1, T2... skipping names the site already uses; none that is there is moved, renamed or removed.
    const used = new Set((await listPlan(scope, input.siteId)).tables.map((t) => t.name.toLowerCase()));
    let n = 0;
    for (const t of draft.tables) {
      let name: string;
      do name = `T${++n}`;
      while (used.has(name.toLowerCase()));
      used.add(name.toLowerCase());
      await addTable(scope, ctx, { siteId: input.siteId, name, ...t });
      tables++;
    }
  }
  return {
    pieces,
    tables,
    walls: draft.walls.length,
    doors: draft.items.filter((i) => i.kind === "door").length,
    windows: draft.items.filter((i) => i.kind === "window").length,
  };
}
