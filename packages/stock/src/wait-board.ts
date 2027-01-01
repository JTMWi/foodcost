import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import { boardName, nextBoardNumber, parkedUntil } from "./kitchen-orders.ts";

/**
 * The wait time screen (John, 1 Jan 2027): the orders put on it, in three columns. A guest sees a number or a first name and a state,
 * never a dish, a price or a table (nothing but what it takes to know whose turn it is).
 *
 * - `received`: booked, and no dish was accepted yet.
 * - `preparing`: the kitchen accepted or finished some dish, and something is still to make.
 * - `ready`: everything is made (or taken off or out of stock, with at least one dish made) and nobody gave it to the guest yet. It
 *   leaves the screen when someone marks it handed over, or after `readyMinutes` on its own.
 */
export const BOARD_STATES = ["received", "preparing", "ready"] as const;
export type BoardState = (typeof BOARD_STATES)[number];

export interface BoardOrder {
  id: string;
  /** The number given out on the business day; null for an order that got none. */
  number: number | null;
  /** The guest's first name, when there is one. */
  name: string | null;
  state: BoardState;
  /** Since when it is in this state, epoch ms. */
  since: number;
  /** Minutes of extra wait the kitchen announced on one of its dishes; 0 = none. */
  extraMinutes: number;
}

export const READY_MINUTES = { min: 1, max: 120, standard: 10 } as const;
/** An order older than this is never on the screen, whatever its state: a forgotten one must not stay for days. */
const OLDEST_MS = 24 * 3_600_000;

export async function boardOrders(
  scope: CompanyScope,
  opts: { siteId: string; readyMinutes?: number; now?: number },
): Promise<BoardOrder[]> {
  const now = opts.now ?? Date.now();
  const keep = Math.min(READY_MINUTES.max, Math.max(READY_MINUTES.min, opts.readyMinutes ?? READY_MINUTES.standard)) * 60_000;
  const orders = await scope
    .selectFrom("kitchen_orders")
    .select(["id", "board_number", "board_name", "created_at", "ready_at", "released_at", "closed_at"])
    .where("site_id", "=", opts.siteId)
    .where("board", "=", 1)
    .where("handed_at", "is", null)
    .where("created_at", ">", now - OLDEST_MS)
    .where((eb) => eb.or([eb("closed_at", "is", null), eb("closed_at", ">", now - keep)]))
    .orderBy("created_at")
    .limit(300)
    .execute();
  if (!orders.length) return [];
  const lines = await scope
    .selectFrom("kitchen_order_lines")
    .select(["order_id", "accepted_at", "done_at", "out_at", "plate_minutes", "extra_minutes"])
    .where(
      "order_id",
      "in",
      orders.map((o) => o.id),
    )
    .where("removed_at", "is", null)
    .execute();
  const out: BoardOrder[] = [];
  for (const o of orders) {
    const mine = lines.filter((l) => l.order_id === o.id);
    const readyAt = o.ready_at == null ? null : Number(o.ready_at);
    const releasedAt = o.released_at == null ? null : Number(o.released_at);
    // An order booked for later is not a guest's wait yet.
    if (
      parkedUntil(
        { readyAt, releasedAt },
        mine.map((l) => ({ plateMinutes: l.plate_minutes, extraMinutes: l.extra_minutes })),
        now,
      ) != null
    )
      continue;
    const toMake = mine.filter((l) => l.done_at == null && l.out_at == null);
    const done = mine.filter((l) => l.done_at != null);
    const extraMinutes = Math.max(0, ...toMake.map((l) => l.extra_minutes ?? 0));
    const base = { id: o.id, number: o.board_number, name: o.board_name, extraMinutes };
    if (toMake.length === 0) {
      // Nothing was made (every dish taken off or out of stock): there is nothing to collect.
      if (done.length === 0) continue;
      const since = Math.max(...done.map((l) => Number(l.done_at)));
      if (now - since > keep) continue;
      out.push({ ...base, state: "ready", since });
      continue;
    }
    const started = mine.filter((l) => l.accepted_at != null || l.done_at != null);
    if (started.length)
      out.push({ ...base, state: "preparing", since: Math.min(...started.map((l) => Number(l.accepted_at ?? l.done_at))) });
    else
      out.push({
        ...base,
        state: "received",
        since: Number(o.ready_at != null && releasedAt == null ? o.ready_at : (releasedAt ?? o.created_at)),
      });
  }
  return out;
}

/**
 * Puts an order on the wait time screen or takes it off, and gives or changes the guest's name. An order that goes on with no number
 * gets the next one. Taking it off keeps its number, so putting it back shows the same one.
 */
export async function setBoard(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; board: unknown; name?: unknown; now?: number },
): Promise<{ board: boolean; number: number | null; name: string | null }> {
  if (typeof input.board !== "boolean") throw new InputError("Say whether the order is on the wait time screen.", "board");
  const now = input.now ?? Date.now();
  const order = await scope
    .selectFrom("kitchen_orders")
    .select(["id", "board_number", "board_name", "handed_at"])
    .where("id", "=", input.orderId)
    .where("site_id", "=", input.siteId)
    .executeTakeFirst();
  if (!order) throw new InputError("That order isn't here.", "id");
  const number = input.board && order.board_number == null ? await nextBoardNumber(scope, input.siteId, now) : order.board_number;
  const name = input.name === undefined ? order.board_name : boardName(input.name);
  await scope
    .updateTable("kitchen_orders")
    .set({ board: input.board ? 1 : 0, board_number: number, board_name: name })
    .where("id", "=", order.id)
    .execute();
  return { board: input.board, number, name };
}

/** Someone gave the order to the guest: it leaves the wait time screen. Asked twice, nothing changes. */
export async function handOver(scope: CompanyScope, input: { orderId: string; siteId: string; now?: number }): Promise<void> {
  const now = input.now ?? Date.now();
  const order = await scope
    .selectFrom("kitchen_orders")
    .select(["id"])
    .where("id", "=", input.orderId)
    .where("site_id", "=", input.siteId)
    .executeTakeFirst();
  if (!order) throw new InputError("That order isn't here.", "id");
  await scope.updateTable("kitchen_orders").set({ handed_at: now }).where("id", "=", order.id).where("handed_at", "is", null).execute();
}
