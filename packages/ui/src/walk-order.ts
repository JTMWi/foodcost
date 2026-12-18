/*
 * The order to walk the storage places of a kitchen plan (ADR 0037, kitchen plan, walk order): the plan is read in four bands from the top
 * and each band is walked along, left to right in the first, right to left in the next, so a person never crosses the room back to the
 * start of a row. Pure; places and sizes are thousandths of the room.
 */
export interface WalkMark {
  locationId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

const BANDS = 4;

/** The stock location ids of the plan's storage places, in the order they are walked. A place on the plan twice counts once. */
export function walkOrder(marks: WalkMark[]): string[] {
  const seen = new Set<string>();
  const stops = marks
    .filter((m): m is WalkMark & { locationId: string } => m.locationId != null && !seen.has(m.locationId) && !!seen.add(m.locationId))
    .map((m) => ({
      id: m.locationId,
      cx: m.x + m.w / 2,
      band: Math.min(BANDS - 1, Math.max(0, Math.floor((m.y + m.h / 2) / (1000 / BANDS)))),
    }));
  stops.sort((a, b) => a.band - b.band || (a.band % 2 === 0 ? a.cx - b.cx : b.cx - a.cx));
  return stops.map((s) => s.id);
}

/** Puts `places` in walk order: those on the plan first as walked, the rest after them as they were. */
export function inWalkOrder<T extends { id: string }>(places: T[], marks: WalkMark[]): T[] {
  const order = walkOrder(marks);
  const rank = (p: T) => {
    const i = order.indexOf(p.id);
    return i < 0 ? order.length : i;
  };
  return places
    .map((p, n) => ({ p, n }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.n - b.n)
    .map((x) => x.p);
}
