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
  soldOut: boolean;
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

/** A moved box pulled onto the left, middle and right lines (and top, middle, bottom) of the other boxes, so a column is straight. */
export function snapped(box: PictureBox, others: PictureBox[]): PictureBox {
  const rest = others.filter((o) => o.id !== box.id);
  const dx = pull(
    [box.x, box.x + box.w / 2, box.x + box.w],
    rest.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w]),
  );
  const dy = pull(
    [box.y, box.y + box.h / 2, box.y + box.h],
    rest.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h]),
  );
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
