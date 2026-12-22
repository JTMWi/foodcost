import { textsOf } from "@foodcost/ui";
import en from "../locales/en/floor.json";

const t = textsOf("admin", en);

export type Shape = "round" | "square" | "rect";
export type Point = [number, number];
export interface Zone {
  id: string;
  name: string;
  tables: number;
  area: Point[] | null;
}
export interface FloorTable {
  id: string;
  zoneId: string | null;
  name: string;
  seats: number;
  minParty: number | null;
  shape: Shape;
  x: number;
  y: number;
  w: number;
  h: number;
  combinable: boolean;
  points: Point[] | null;
  color?: string | null;
  /** Where each chair stands, as fractions of the table's box; null = spread round the table. */
  chairs?: [number, number][] | null;
}
export interface Wall {
  id: string;
  points: Point[];
  thickness: number;
}
export type ItemKind =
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
/** What each kind of furniture measures at 100 %, in thousandths of the room (the server holds the same list). */
export const ITEM_SIZES: Record<ItemKind, { w: number; h: number }> = {
  bench: { w: 160, h: 50 },
  bar: { w: 300, h: 70 },
  counter: { w: 240, h: 70 },
  sofa: { w: 160, h: 80 },
  plant: { w: 60, h: 60 },
  door: { w: 90, h: 20 },
  window: { w: 100, h: 20 },
  stairs: { w: 120, h: 160 },
  cupboard: { w: 100, h: 50 },
  fridge: { w: 80, h: 80 },
  freezer: { w: 80, h: 80 },
  shelving: { w: 140, h: 50 },
  sink: { w: 100, h: 70 },
  oven: { w: 90, h: 80 },
  hob: { w: 100, h: 80 },
  worktop: { w: 220, h: 70 },
  dishwasher: { w: 80, h: 70 },
};
/** Which furniture can be added in which room (the server holds the same lists). */
export const ROOM_KINDS: Record<"dining" | "kitchen", ItemKind[]> = {
  dining: ["bench", "bar", "counter", "sofa", "plant", "door", "window", "stairs", "cupboard"],
  kitchen: ["fridge", "freezer", "shelving", "sink", "oven", "hob", "worktop", "dishwasher", "door", "window", "stairs", "cupboard"],
};
export const ITEM_KINDS = ROOM_KINDS.dining;
export interface Item {
  id: string;
  kind: ItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  color?: string | null;
}
export interface Plan {
  zones: Zone[];
  tables: FloorTable[];
  walls: Wall[];
  items: Item[];
  seats: number;
  /** How many metres the plan is across (only when one site was asked for). */
  widthM?: number | null;
}

/** Metres for a length in thousandths of the plan, as a short number: one decimal under 10 m, whole above. */
export function metres(thousandths: number, widthM: number): string {
  const m = (thousandths * widthM) / 1000;
  return m < 10 ? String(Math.round(m * 10) / 10) : String(Math.round(m));
}
export type Change = (send: () => Promise<string | null>) => Promise<void>;

export const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("floor.failed"));
/** The name of a kind of furniture, from the words file (each key written out, so `pnpm texts` can see it is used). */
export function itemName(kind: ItemKind): string {
  switch (kind) {
    case "bench":
      return t("floor.item_bench");
    case "bar":
      return t("floor.item_bar");
    case "counter":
      return t("floor.item_counter");
    case "sofa":
      return t("floor.item_sofa");
    case "plant":
      return t("floor.item_plant");
    case "door":
      return t("floor.item_door");
    case "window":
      return t("floor.item_window");
    case "stairs":
      return t("floor.item_stairs");
    case "cupboard":
      return t("floor.item_cupboard");
    case "fridge":
      return t("floor.item_fridge");
    case "freezer":
      return t("floor.item_freezer");
    case "shelving":
      return t("floor.item_shelving");
    case "sink":
      return t("floor.item_sink");
    case "oven":
      return t("floor.item_oven");
    case "hob":
      return t("floor.item_hob");
    case "worktop":
      return t("floor.item_worktop");
    case "dishwasher":
      return t("floor.item_dishwasher");
  }
}
export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));
export const asPoints = (pts: readonly Point[]) => pts.map((p) => `${p[0]},${p[1]}`).join(" ");
/** The four corners of a table's box, to start reshaping it. */
export const cornersOf = (t: Pick<FloorTable, "x" | "y" | "w" | "h">): Point[] => [
  [t.x, t.y],
  [t.x + t.w, t.y],
  [t.x + t.w, t.y + t.h],
  [t.x, t.y + t.h],
];
/** A new point halfway between point `i` and the next one (the first, after the last). */
export function withExtra(pts: readonly Point[], i: number): Point[] {
  const a = pts[i]!;
  const b = pts[(i + 1) % pts.length]!;
  return [...pts.slice(0, i + 1), [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)], ...pts.slice(i + 1)];
}

/** Whether a point lies inside a polygon (ray casting). */
export function inside(x: number, y: number, polygon: readonly Point[]): boolean {
  let yes = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) yes = !yes;
  }
  return yes;
}

/** The side of a chair in thousandths of the room: it follows the size of its table. */
export const chairSize = (t: Pick<FloorTable, "w" | "h">) => clamp(Math.round(Math.min(t.w, t.h) * 0.3), 18, 60);

/** `n` chairs spread evenly round a table of this box, just outside it (fractions of the box, as stored). */
export function autoChairs(n: number, shape: Shape, w: number, h: number): [number, number][] {
  const d = chairSize({ w, h }) * 0.65;
  const out: [number, number][] = [];
  if (n <= 0 || w <= 0 || h <= 0) return out;
  if (shape === "round") {
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      out.push([0.5 + Math.cos(a) * (0.5 + d / w), 0.5 + Math.sin(a) * (0.5 + d / h)]);
    }
  } else {
    // Along the outline of the box grown by d, from the middle of the top side, clockwise.
    const W = w + 2 * d;
    const H = h + 2 * d;
    const total = 2 * (W + H);
    for (let i = 0; i < n; i++) {
      let s = (W / 2 + (total * i) / n) % total;
      let px: number;
      let py: number;
      if (s < W) [px, py] = [s, 0];
      else if ((s -= W) < H) [px, py] = [W, s];
      else if ((s -= H) < W) [px, py] = [W - s, H];
      else [px, py] = [0, H - (s - W)];
      out.push([(px - d) / w, (py - d) / h]);
    }
  }
  return out.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
}

/** `n` stools in a row along the bottom of a bar of this box, just outside it (fractions of the box, as stored). */
export function barChairs(n: number, w: number, h: number): [number, number][] {
  const d = chairSize({ w, h }) * 0.65;
  return Array.from({ length: n }, (_, i): [number, number] => [
    Math.round(((i + 0.5) / n) * 1000) / 1000,
    Math.round((1 + d / h) * 1000) / 1000,
  ]);
}

/** The chairs a table has: the ones placed by hand, or the ones the plan spreads. */
export const chairsOf = (t: Pick<FloorTable, "shape" | "w" | "h" | "seats" | "chairs">): [number, number][] =>
  t.chairs && t.chairs.length === t.seats ? t.chairs : autoChairs(t.seats, t.shape, t.w, t.h);

/** Where one more chair goes: the free place, among those the plan would spread for one more, farthest from the chairs there are. */
export function nextChair(t: Pick<FloorTable, "shape" | "w" | "h" | "seats" | "chairs">): [number, number] {
  const have = chairsOf(t);
  const spots = autoChairs(have.length + 1, t.shape, t.w, t.h);
  let best = spots[0]!;
  let far = -1;
  for (const s of spots) {
    const near = Math.min(...have.map((c) => Math.hypot((c[0] - s[0]) * t.w, (c[1] - s[1]) * t.h)), Infinity);
    if (near > far) {
      far = near;
      best = s;
    }
  }
  return best;
}
