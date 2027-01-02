/**
 * The blocks of Home (ADR 0032, "Blocks a person can arrange"), by the id a saved layout names them with, in the order Home
 * draws them while nobody chose another. A block is drawn only when the server answered something for it, so this list
 * says where a block goes, never who may see it. The order is John's choice of 2026-12-15: what needs doing now first (clock, next shift,
 * tasks, then a planner's and the kitchen's counts), the numbers that change slowly (hours and the counters) last. A new block is a new id here and a case in `@foodcost/ui/home`.
 */
export const HOME_DEFAULT = [
  "clock",
  "next-shift",
  "tasks",
  "answers",
  "who-is-in",
  "due",
  "low-stock",
  "orders",
  "sold",
  "supplier-prices",
  "quotes",
  "temperatures",
  "hours",
  "student",
  "extra-days",
] as const;
export type HomeBlockId = (typeof HOME_DEFAULT)[number];

/** What a person chose (`GET /home-layout`): the blocks they placed, in their order, and the ones they hid. */
export interface HomeLayout {
  order: HomeBlockId[];
  hidden: HomeBlockId[];
}

/**
 * Every block in the person's order. The blocks they placed come as they placed them; a block their order does not name (one
 * added to the app since, or one they never had) goes right after the block that comes before it in the standard order, so it
 * lands where everyone else sees it. No choice gives the standard order.
 */
export function arrangedOrder(layout: HomeLayout | null | undefined, standard: readonly HomeBlockId[] = HOME_DEFAULT): HomeBlockId[] {
  const order = [...new Set((layout?.order ?? []).filter((id) => standard.includes(id)))];
  standard.forEach((id, i) => {
    if (order.includes(id)) return;
    const before = i === 0 ? -1 : order.indexOf(standard[i - 1]!);
    order.splice(before + 1, 0, id);
  });
  return order;
}

/** The blocks Home draws, in order: the person's order without the ones they hid. */
export function shownOrder(layout: HomeLayout | null | undefined, standard: readonly HomeBlockId[] = HOME_DEFAULT): HomeBlockId[] {
  const hidden = layout?.hidden ?? [];
  return arrangedOrder(layout, standard).filter((id) => !hidden.includes(id));
}

/**
 * `order` with `id` put at place `to` (counted from 0) among the `listed` blocks, the ones the person sees while arranging. A
 * block that is not listed (one another app draws, or one this person does not have now) keeps the place it had.
 */
export function placeBlock(order: readonly HomeBlockId[], id: HomeBlockId, to: number, listed: readonly HomeBlockId[]): HomeBlockId[] {
  const slots = order.flatMap((b, i) => (listed.includes(b) ? [i] : []));
  const seq = slots.map((i) => order[i]!);
  const from = seq.indexOf(id);
  if (from < 0) return [...order];
  const at = Math.max(0, Math.min(seq.length - 1, to));
  seq.splice(at, 0, ...seq.splice(from, 1));
  const out = [...order];
  slots.forEach((slot, n) => (out[slot] = seq[n]!));
  return out;
}

/**
 * Where a dragged row lands: its place (from 0) in the list once it is let go at height `y`, given the middle of every row
 * as they stand now and the place it came `from`. It passes a row when the pointer is past that row's middle.
 */
export function dropPlace(middles: readonly number[], from: number, y: number): number {
  return middles.filter((mid, i) => i !== from && mid < y).length;
}
