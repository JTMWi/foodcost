import type { Item, Point, Wall } from "./floor-shared.ts";

/** How close to a wall, in thousandths of the room, a door or window must be put down to settle on it. */
export const SNAP_DISTANCE = 40;

/** What a door or window needs to sit in a wall: its box, and the turn of the wall it sits in. */
export interface Settled {
  x: number;
  y: number;
  rotation: number;
}

/** The point of the segment a to b nearest to p, with how far that is. */
function nearestOn(a: Point, b: Point, p: Point): { x: number; y: number; d: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const k = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  const x = a[0] + k * dx;
  const y = a[1] + k * dy;
  return { x, y, d: Math.hypot(p[0] - x, p[1] - y) };
}

/**
 * A door or window put down near a wall settles on it: its middle goes onto the wall and it turns to lie along it. Away from every wall
 * it stays where it was put, with the turn it has. The box (before turning) stays inside the room, as the server asks.
 */
export function settleOnWall(
  item: Pick<Item, "w" | "h" | "rotation">,
  x: number,
  y: number,
  walls: readonly Pick<Wall, "points">[],
): Settled {
  const centre: Point = [x + item.w / 2, y + item.h / 2];
  let best: { x: number; y: number; d: number; angle: number } | null = null;
  for (const wall of walls) {
    for (let i = 0; i + 1 < wall.points.length; i++) {
      const a = wall.points[i]!;
      const b = wall.points[i + 1]!;
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const near = nearestOn(a, b, centre);
      if (near.d <= SNAP_DISTANCE && (!best || near.d < best.d)) {
        best = { ...near, angle: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI };
      }
    }
  }
  if (!best) return { x, y, rotation: item.rotation };
  const w = item.w;
  const h = item.h;
  return {
    x: Math.max(0, Math.min(1000 - w, Math.round(best.x - w / 2))),
    y: Math.max(0, Math.min(1000 - h, Math.round(best.y - h / 2))),
    rotation: ((Math.round(best.angle) % 180) + 180) % 180,
  };
}

/** How close, in thousandths of the room, a dragged point must come to the line of another point to settle on it. */
export const SNAP_POINT = 15;

/**
 * A dragged corner or wall point settles on the line (across or down) of another point when it comes close: a wall then meets the
 * room's edge exactly, and two walls line up. Each direction settles on its own, so a point can settle on one and move freely on the
 * other. A point at the same place as the dragged one when it was picked up (a room's closing point) is not a target.
 */
export function snapPoint(at: Point, others: readonly Point[], from: Point, distance = SNAP_POINT): Point {
  let x = at[0];
  let y = at[1];
  let nx = distance + 1;
  let ny = distance + 1;
  for (const o of others) {
    if (o[0] === from[0] && o[1] === from[1]) continue;
    const dx = Math.abs(o[0] - at[0]);
    const dy = Math.abs(o[1] - at[1]);
    if (dx <= distance && dx < nx) {
      nx = dx;
      x = o[0];
    }
    if (dy <= distance && dy < ny) {
      ny = dy;
      y = o[1];
    }
  }
  return [x, y];
}
