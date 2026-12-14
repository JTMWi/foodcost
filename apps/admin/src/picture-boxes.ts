import type { PictureBox } from "@foodcost/ui/picture-menu";

/*
 * What the picture menu editor works out before anything is drawn or sent: where a box lands when it is moved or sized, the lines of
 * other boxes it snaps to, and the box "Same again below" makes. Places are fractions of the picture (0 to 1). Pure, so the sums are
 * checked by hand in the tests.
 */
export const BOX_MIN = 0.01;
/** How near a line of another box pulls: 0.6 % of the picture. */
export const SNAP = 0.006;
/** One press of an arrow key, and one with Shift held. */
export const STEP = 0.002;
export const BIG_STEP = 0.01;

export interface Dish {
  id: string;
  category: string | null;
  name: string;
  priceCents: number | null;
  /** The price per kind of sale; the editor shows the one the menu or the box asks for. */
  prices?: Partial<Record<"dine_in" | "takeaway" | "delivery", number | null>>;
  soldOut: boolean;
  description?: string | null;
  allergens?: { known: boolean; contains: string[]; mayContain: string[] };
}

const round = (n: number) => Math.round(n * 10000) / 10000;
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** A box kept whole inside the picture: no smaller than the least size, never over an edge. */
export function keepInside(box: PictureBox): PictureBox {
  const w = within(box.w, BOX_MIN, 1);
  const h = within(box.h, BOX_MIN, 1);
  return { ...box, w: round(w), h: round(h), x: round(within(box.x, 0, 1 - w)), y: round(within(box.y, 0, 1 - h)) };
}

/** The nearest of `lines` to any of `mine`, as the distance to move, or 0 when none is near enough. */
function pull(mine: number[], lines: number[]): number {
  let best = 0;
  let bestSize = SNAP;
  for (const m of mine)
    for (const l of lines) {
      const d = l - m;
      if (Math.abs(d) <= bestSize && Math.abs(d) > 0) {
        best = d;
        bestSize = Math.abs(d);
      } else if (d === 0) return 0;
    }
  return best;
}

/**
 * Guide lines the owner lays over the picture to line boxes up: `down` are lines from top to bottom (each a place from the left),
 * `across` are lines from left to right (each a place from the top). They belong to the editor and never reach a screen.
 */
export interface Guides {
  down: number[];
  across: number[];
}
export const NO_GUIDES: Guides = { down: [], across: [] };
/** A guide line kept on the picture. */
export const guideAt = (n: number): number => round(within(n, 0, 1));
/** What was kept for a menu, read back: only numbers on the picture, at most 40 lines each way. */
export function readGuides(text: string | null): Guides {
  try {
    const v = JSON.parse(text ?? "") as Partial<Record<keyof Guides, unknown>>;
    const list = (l: unknown) =>
      Array.isArray(l) ? l.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1).slice(0, 40) : [];
    return { down: list(v?.down), across: list(v?.across) };
  } catch {
    return NO_GUIDES;
  }
}

/**
 * A moved box pulled onto the left, middle and right lines (and top, middle, bottom) of the other boxes, so a column is straight, and
 * onto the guide lines the same way.
 */
export function snapped(box: PictureBox, others: PictureBox[], guides: Guides = NO_GUIDES): PictureBox {
  const rest = others.filter((o) => o.id !== box.id);
  const dx = pull([box.x, box.x + box.w / 2, box.x + box.w], [...guides.down, ...rest.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])]);
  const dy = pull([box.y, box.y + box.h / 2, box.y + box.h], [...guides.across, ...rest.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])]);
  return keepInside({ ...box, x: box.x + dx, y: box.y + dy });
}

export const moved = (box: PictureBox, dx: number, dy: number): PictureBox => keepInside({ ...box, x: box.x + dx, y: box.y + dy });

/** A box made wider or taller from its bottom right corner; its top left corner stays. */
export function sized(box: PictureBox, dw: number, dh: number): PictureBox {
  const w = within(box.w + dw, BOX_MIN, 1 - box.x);
  const h = within(box.h + dh, BOX_MIN, 1 - box.y);
  return { ...box, w: round(w), h: round(h) };
}

/** The dish after this one in its category, in the order of the menu; null at the end of the category. */
export function nextDish(dishes: Dish[], itemId: string): Dish | null {
  const at = dishes.findIndex((d) => d.id === itemId);
  if (at < 0) return null;
  const next = dishes[at + 1];
  return next && next.category === dishes[at]!.category ? next : null;
}

/**
 * "Same again below": the same box one row down, for the next dish of the category. Null when there is no next dish or no room
 * under the box.
 */
export function sameBelow(box: PictureBox, dishes: Dish[], id: string): PictureBox | "noDish" | "noRoom" {
  const next = nextDish(dishes, box.itemId);
  if (!next) return "noDish";
  if (box.y + 2 * box.h > 1.0001) return "noRoom";
  return { ...box, id, itemId: next.id, y: round(box.y + box.h) };
}

/**
 * The column tool: the same box again for each next dish of the category, `count` times at most, each `gap` under the one before. It
 * stops at the last dish of the category or at the bottom of the picture, and says which, so the person knows why fewer were made.
 */
export function columnBelow(
  box: PictureBox,
  dishes: Dish[],
  count: number,
  gap: number,
  id: () => string,
): { boxes: PictureBox[]; stopped: "noDish" | "noRoom" | null } {
  const boxes: PictureBox[] = [];
  let last = box;
  for (let n = 0; n < count; n++) {
    const next = nextDish(dishes, last.itemId);
    if (!next) return { boxes, stopped: "noDish" };
    const y = round(last.y + last.h + gap);
    if (y + last.h > 1.0001) return { boxes, stopped: "noRoom" };
    last = { ...last, id: id(), itemId: next.id, y };
    boxes.push(last);
  }
  return { boxes, stopped: null };
}

/** How many dishes follow this one in its category. */
export function dishesAfter(dishes: Dish[], itemId: string): number {
  let n = 0;
  for (let next = nextDish(dishes, itemId); next; next = nextDish(dishes, next.id)) n++;
  return n;
}

/*
 * Colours: the picture's pixels (a small copy, read once), the colour at a spot, the average colour under a box, and how well a text
 * colour stands out from it (the WCAG contrast ratio, 1 to 21). Text on a menu is large, so under 3 to 1 counts as hard to read.
 */
export interface Pixels {
  width: number;
  height: number;
  /** Red, green, blue, alpha per pixel, row by row. */
  data: ArrayLike<number>;
}
export const HARD_TO_READ = 3;
const HEX = /^#[0-9a-fA-F]{6}$/;

const two = (n: number) =>
  Math.round(within(n, 0, 255))
    .toString(16)
    .padStart(2, "0");
export const hexOf = (r: number, g: number, b: number): string => `#${two(r)}${two(g)}${two(b)}`;

/** The colour at a spot of the picture (fractions from the left and the top). */
export function pixelAt(p: Pixels, fx: number, fy: number): string {
  const x = within(Math.floor(fx * p.width), 0, p.width - 1);
  const y = within(Math.floor(fy * p.height), 0, p.height - 1);
  const i = (y * p.width + x) * 4;
  return hexOf(p.data[i]!, p.data[i + 1]!, p.data[i + 2]!);
}

/** The average colour of the picture under a box. */
export function averageUnder(p: Pixels, box: Pick<PictureBox, "x" | "y" | "w" | "h">): string {
  const x0 = within(Math.floor(box.x * p.width), 0, p.width - 1);
  const y0 = within(Math.floor(box.y * p.height), 0, p.height - 1);
  const x1 = within(Math.ceil((box.x + box.w) * p.width), x0 + 1, p.width);
  const y1 = within(Math.ceil((box.y + box.h) * p.height), y0 + 1, p.height);
  let r = 0;
  let g = 0;
  let b = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * p.width + x) * 4;
      r += p.data[i]!;
      g += p.data[i + 1]!;
      b += p.data[i + 2]!;
    }
  const n = (x1 - x0) * (y1 - y0);
  return hexOf(r / n, g / n, b / n);
}

function luminance(hex: string): number {
  const part = (at: number) => {
    const v = parseInt(hex.slice(at, at + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
}

/** The contrast ratio of two colours, 1 (the same) to 21 (black on white); null when either is not a colour. */
export function contrast(a: string, b: string): number | null {
  if (!HEX.test(a) || !HEX.test(b)) return null;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** Whether a box's text is hard to read on what is behind it: its patch, or else the picture under it (when the pixels are known). */
export function hardToRead(box: PictureBox, pixels: Pixels | null): boolean {
  const behind = box.patch ?? (pixels ? averageUnder(pixels, box) : null);
  const ratio = behind ? contrast(box.color, behind) : null;
  return ratio !== null && ratio < HARD_TO_READ;
}
