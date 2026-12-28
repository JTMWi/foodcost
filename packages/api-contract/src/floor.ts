/**
 * The floor plan routes (ADR 0037), mounted at `/kitchen` for the apps: what each takes and answers. Places and sizes are thousandths
 * of the room (0 to 1000), never pixels.
 */
export type FloorShape = "round" | "square" | "rect";
export type FloorPoint = [number, number];
export type FloorRoom = "dining" | "kitchen";
export type FloorItemKind =
  | "bench"
  | "bar"
  | "counter"
  | "sofa"
  | "plant"
  | "door"
  | "window"
  | "stairs"
  | "cupboard"
  | "fridge"
  | "freezer"
  | "shelving"
  | "sink"
  | "oven"
  | "hob"
  | "worktop"
  | "dishwasher";

export interface FloorZone {
  id: string;
  siteId: string;
  name: string;
  /** How many tables it holds. */
  tables: number;
  /** Its outline on the plan (3 or more corners); null = none. */
  area: FloorPoint[] | null;
}
export interface FloorTable {
  id: string;
  siteId: string;
  zoneId: string | null;
  name: string;
  seats: number;
  /** The smallest party worth giving this table; null = any. */
  minParty: number | null;
  shape: FloorShape;
  x: number;
  y: number;
  w: number;
  h: number;
  /** False keeps it from being joined to other tables for a large party. */
  combinable: boolean;
  /** The corners when the table was reshaped; null = the plain box or ellipse. */
  points: FloorPoint[] | null;
  /** `#rrggbb`, or null for the look's own colour. */
  color: string | null;
  /** Where each chair stands, as fractions of the table's box; null = spread round the table. */
  chairs: [number, number][] | null;
}
export interface FloorWall {
  id: string;
  siteId: string;
  points: FloorPoint[];
  thickness: number;
}
export interface FloorItem {
  id: string;
  siteId: string;
  kind: FloorItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, 0 to 359. */
  rotation: number;
  /** `#rrggbb`, or null for the look's own colour. */
  color: string | null;
}
/** A kitchen station or a stock location placed on the kitchen plan: exactly one of the two ids is set. */
export interface FloorMark {
  id: string;
  siteId: string;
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
export interface FloorUnplaced {
  kind: "station" | "storage";
  id: string;
  name: string;
}
export interface FloorPlan {
  zones: FloorZone[];
  tables: FloorTable[];
  walls: FloorWall[];
  items: FloorItem[];
  /** Every seat on the plan. */
  seats: number;
  /** The kitchen plan only: what is placed on it, and what is still to place. Empty lists for the dining room. */
  marks: FloorMark[];
  unplaced: FloorUnplaced[];
  /** How many metres the plan is across; null when no site was asked for. */
  widthM: number | null;
}

/** What can be sent about a table. Adding one needs the site; a change sends only what changes. */
export interface FloorTableBody {
  siteId?: string;
  zoneId?: string | null;
  name?: string;
  /** Null is a field left empty: the server answers what to type. */
  seats?: number | null;
  minParty?: number | null;
  shape?: FloorShape;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  combinable?: boolean;
  color?: string | null;
  chairs?: [number, number][] | null;
  points?: FloorPoint[] | null;
}
export interface FloorWallBody {
  siteId?: string;
  room?: FloorRoom;
  points?: FloorPoint[];
  thickness?: number;
}
export interface FloorItemBody {
  siteId?: string;
  room?: FloorRoom;
  kind?: FloorItemKind;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rotation?: number;
  color?: string | null;
}
export interface FloorMarkBody {
  siteId?: string;
  stationId?: string;
  locationId?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rotation?: number;
}

/** A room as read from photos, in metres: only ever a draft. */
export interface FloorReading {
  outline: { x: number; y: number }[];
  openings: { kind: "door" | "window"; wall: number; along: number; width: number }[];
  pieces: { kind: FloorItemKind; x: number; y: number; width: number; depth: number; rotation: number }[];
  tables: { shape: FloorShape; x: number; y: number; width: number; depth: number; seats: number }[];
  confidence: "low" | "medium" | "high";
  /** What the reader was not sure about, in its own words. */
  notes: string;
}
/** The same room in the plan's own measures, as the screen draws it before it is kept. */
export interface FloorDraft {
  walls: { points: FloorPoint[]; thickness: number }[];
  items: { kind: "door" | "window"; x: number; y: number; w: number; h: number; rotation: number }[];
  pieces: { kind: FloorItemKind; x: number; y: number; w: number; h: number; rotation: number }[];
  tables: { shape: FloorShape; seats: number; x: number; y: number; w: number; h: number }[];
  /** Each wall's length in metres, in the order of the outline. */
  lengths: number[];
  metresAcross: number;
  /** True when the person gave a length; false while it is the reader's own guess. */
  scaled: boolean;
}
/** The one wall the person measured, and its length in metres. */
export interface FloorAnchor {
  wall: number;
  metres: number;
}

type Made = { id: string };
type Done = { ok: true };

export interface FloorApi {
  "GET /floor": { query: { siteId?: string; room?: FloorRoom }; answer: FloorPlan };
  /** `widthM` may be the text as typed: the server reads the number from it. */
  "PUT /floor/scale": { body: { siteId: string; widthM: number | string }; answer: { widthM: number } };
  "POST /floor/zones": { body: { siteId: string; name: string }; answer: Made };
  "PATCH /floor/zones/:id": { body: { name?: string; area?: FloorPoint[] | null }; answer: Done };
  "PUT /floor/zones/:id/tables": { body: { tableIds: string[] }; answer: Done };
  "DELETE /floor/zones/:id": { answer: Done };
  "POST /floor/tables": { body: FloorTableBody & { siteId: string }; answer: Made };
  "PATCH /floor/tables/:id": { body: FloorTableBody; answer: Done };
  "DELETE /floor/tables/:id": { answer: Done };
  "POST /floor/walls": { body: FloorWallBody & { siteId: string; points: FloorPoint[] }; answer: Made };
  "PATCH /floor/walls/:id": { body: FloorWallBody; answer: Done };
  "DELETE /floor/walls/:id": { answer: Done };
  "POST /floor/items": { body: FloorItemBody & { siteId: string; kind: FloorItemKind }; answer: Made };
  "PATCH /floor/items/:id": { body: FloorItemBody; answer: Done };
  "DELETE /floor/items/:id": { answer: Done };
  "POST /floor/marks": { body: FloorMarkBody & { siteId: string }; answer: Made };
  "PATCH /floor/marks/:id": { body: FloorMarkBody; answer: Done };
  "DELETE /floor/marks/:id": { answer: Done };
  /** `photos` are the pictures as base64 text. */
  "POST /floor/draft": {
    body: { siteId: string; room: FloorRoom; photos: string[] };
    answer: { reading: FloorReading; draft: FloorDraft };
  };
  "POST /floor/draft/fit": { body: { reading: FloorReading; anchor?: FloorAnchor | null }; answer: { draft: FloorDraft } };
  "POST /floor/draft/keep": {
    body: { siteId: string; room: FloorRoom; reading: FloorReading; anchor?: FloorAnchor | null; replace?: boolean; things?: boolean };
    answer: { walls: number; doors: number; windows: number; pieces: number; tables: number };
  };
}
