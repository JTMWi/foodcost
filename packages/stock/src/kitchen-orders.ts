import type { CompanyScope } from "@foodcost/db";
import { InputError, stationOfDishes } from "@foodcost/kitchen";
import { recordUsage } from "./usage.ts";

/**
 * Orders for the kitchen before a till sends them (ADR 0029, amendment "orders, courses and the timer"): front of house books several
 * dishes as one order (a table or a name; never a price), a kitchen display accepts it with a tap and marks its dishes done.
 *
 * - A line keeps the dish's name, course, station and minutes to plate as they were when it was booked.
 * - Accepting is per display: it accepts the lines that display owns (its stations, and the dishes without a station). The minutes to
 *   plate count down from that moment.
 * - Done books the dish as sold through `recordUsage`, with the line's id as the event's id, so it is recorded once and shows in the
 *   Order History, where a guest sending it back is marked. Booking an order moves no stock by itself.
 * - An order is closed when every line is done or taken off.
 */
export interface TicketLine {
  id: string;
  name: string;
  qty: number;
  note: string | null;
  course: string | null;
  stationId: string | null;
  plateMinutes: number | null;
  acceptedAt: number | null;
  doneAt: number | null;
  /** True when the asking display makes it: one of its stations, or a dish without a station. */
  own: boolean;
}
export interface Ticket {
  id: string;
  label: string;
  note: string | null;
  at: number;
  lines: TicketLine[];
}

const LINES_MAX = 60;
const text = (raw: unknown, max: number): string | null => {
  const s = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  return s ? s.slice(0, max) : null;
};
const owns = (stations: readonly string[], stationId: string | null) => !stations.length || !stationId || stations.includes(stationId);

/** Books an order: a table or a name, and its dishes. Returns the order's id. */
export async function bookOrder(
  scope: CompanyScope,
  input: {
    siteId: unknown;
    label: unknown;
    note?: unknown;
    lines: unknown;
    userId: string | null;
    now?: number;
    /** A till's own id for the order (and `id` on each line): sending it again books nothing twice. */
    id?: string;
  },
): Promise<string> {
  if (input.id && (await scope.selectFrom("kitchen_orders").select("id").where("id", "=", input.id).executeTakeFirst())) return input.id;
  const site =
    typeof input.siteId === "string"
      ? await scope.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst()
      : undefined;
  if (!site) throw new InputError("Choose the site.", "siteId");
  const label = text(input.label, 40);
  if (!label) throw new InputError("Say which table or name the order is for.", "label");
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new InputError("Add at least one dish.", "lines");
  if (input.lines.length > LINES_MAX) throw new InputError(`An order has at most ${LINES_MAX} lines.`, "lines");
  const asked = input.lines.map((l) => {
    const o = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
    const qty = o.qty === undefined ? 1 : o.qty;
    if (typeof o.menuItemId !== "string") throw new InputError("Choose a dish from the menu.", "lines");
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 99)
      throw new InputError("How many is a whole number from 1 to 99.", "lines");
    return { menuItemId: o.menuItemId, qty, note: text(o.note, 120), id: typeof o.id === "string" ? o.id : crypto.randomUUID() };
  });
  const ids = [...new Set(asked.map((l) => l.menuItemId))];
  const dishes = new Map(
    (
      await scope
        .selectFrom("menu_items")
        .select(["id", "name", "course", "plate_minutes"])
        .where("id", "in", ids)
        .where("archived_at", "is", null)
        .execute()
    ).map((d) => [d.id, d]),
  );
  if (dishes.size !== ids.length) throw new InputError("One of the dishes is no longer on the menu.", "lines");
  const stations = await stationOfDishes(scope, site.id);
  const now = input.now ?? Date.now();
  const id = input.id ?? crypto.randomUUID();
  await scope
    .insertInto("kitchen_orders", {
      id,
      site_id: site.id,
      label,
      note: text(input.note, 200),
      created_by: input.userId,
      created_at: now,
      closed_at: null,
    })
    .execute();
  let position = 0;
  for (const l of asked) {
    const d = dishes.get(l.menuItemId)!;
    await scope
      .insertInto("kitchen_order_lines", {
        id: l.id,
        order_id: id,
        position: position++,
        menu_item_id: d.id,
        name: d.name,
        qty: l.qty,
        note: l.note,
        course: d.course,
        station_id: stations.get(d.id) ?? null,
        plate_minutes: d.plate_minutes,
        accepted_at: null,
        done_at: null,
        removed_at: null,
      })
      .execute();
  }
  return id;
}

async function tickets(
  scope: CompanyScope,
  siteId: string,
  stations: readonly string[],
  which: "open" | { id: string },
): Promise<Ticket[]> {
  let q = scope.selectFrom("kitchen_orders").select(["id", "label", "note", "created_at"]).where("site_id", "=", siteId);
  q = which === "open" ? q.where("closed_at", "is", null) : q.where("id", "=", which.id);
  const orders = await q.orderBy("created_at").limit(200).execute();
  if (!orders.length) return [];
  const lines = await scope
    .selectFrom("kitchen_order_lines")
    .selectAll()
    .where(
      "order_id",
      "in",
      orders.map((o) => o.id),
    )
    .where("removed_at", "is", null)
    .orderBy("position")
    .execute();
  return orders.map((o) => ({
    id: o.id,
    label: o.label,
    note: o.note,
    at: Number(o.created_at),
    lines: lines
      .filter((l) => l.order_id === o.id)
      .map((l) => ({
        id: l.id,
        name: l.name,
        qty: Number(l.qty),
        note: l.note,
        course: l.course,
        stationId: l.station_id,
        plateMinutes: l.plate_minutes,
        acceptedAt: l.accepted_at == null ? null : Number(l.accepted_at),
        doneAt: l.done_at == null ? null : Number(l.done_at),
        own: owns(stations, l.station_id),
      })),
  }));
}

/**
 * The orders a display still has work on, oldest first: those with a line of its own that is not done. `stations` are the stations the
 * display shows (already checked to exist); none means every line is its own. Every line of such an order is returned, own or not.
 */
export async function openOrders(scope: CompanyScope, opts: { siteId: string; stations?: readonly string[] }): Promise<Ticket[]> {
  return (await tickets(scope, opts.siteId, opts.stations ?? [], "open")).filter((t) => t.lines.some((l) => l.own && l.doneAt == null));
}

async function one(scope: CompanyScope, siteId: string, stations: readonly string[], orderId: string): Promise<Ticket> {
  const found = (await tickets(scope, siteId, stations, { id: orderId }))[0];
  if (!found) throw new InputError("That order isn't there any more.", "id");
  return found;
}

/** A display accepts an order: its own lines that nobody accepted yet start counting from now. Asked twice, nothing changes. */
export async function acceptOrder(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; stations?: readonly string[]; now?: number },
): Promise<Ticket> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId);
  const ids = ticket.lines.filter((l) => l.own && l.acceptedAt == null && l.doneAt == null).map((l) => l.id);
  if (ids.length) await scope.updateTable("kitchen_order_lines").set({ accepted_at: now }).where("id", "in", ids).execute();
  return one(scope, input.siteId, stations, input.orderId);
}

/**
 * Marks the display's own lines of an order done (or one of them), and books each as sold. A line nobody accepted is accepted at the
 * same moment. A dish that can't be booked (it left the menu) is still done: the kitchen is never held up by the stock.
 */
export async function finishLines(
  scope: CompanyScope,
  input: {
    orderId: string;
    siteId: string;
    stations?: readonly string[];
    lineId?: string | null;
    userId: string | null;
    deviceId?: string | null;
    now?: number;
  },
): Promise<Ticket> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId);
  const mine = ticket.lines.filter((l) => l.own && l.doneAt == null && (!input.lineId || l.id === input.lineId));
  if (input.lineId && !mine.length) throw new InputError("That dish isn't open on this display.", "lineId");
  const rows = mine.length
    ? await scope
        .selectFrom("kitchen_order_lines")
        .select(["id", "menu_item_id"])
        .where(
          "id",
          "in",
          mine.map((l) => l.id),
        )
        .execute()
    : [];
  for (const l of mine) {
    await scope
      .updateTable("kitchen_order_lines")
      .set({ done_at: now, accepted_at: l.acceptedAt ?? now })
      .where("id", "=", l.id)
      .execute();
    const dish = rows.find((r) => r.id === l.id)?.menu_item_id;
    if (!dish) continue;
    try {
      await recordUsage(scope, {
        kind: "sold",
        menuItemId: dish,
        qty: l.qty,
        siteId: input.siteId,
        userId: input.userId,
        deviceId: input.deviceId ?? null,
        stationId: l.stationId,
        eventId: l.id,
        at: now,
      });
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
    }
  }
  const left = await scope
    .selectFrom("kitchen_order_lines")
    .select("id")
    .where("order_id", "=", input.orderId)
    .where("removed_at", "is", null)
    .where("done_at", "is", null)
    .executeTakeFirst();
  if (!left)
    await scope
      .updateTable("kitchen_orders")
      .set({ closed_at: now })
      .where("id", "=", input.orderId)
      .where("closed_at", "is", null)
      .execute();
  return one(scope, input.siteId, stations, input.orderId);
}

/**
 * A display corrects an order it has work on: takes back its Accept, changes how many of a dish, or takes a dish off. Only the
 * display's own dishes that are not done: a done dish was booked as sold, and is corrected like any sale (sent back, or in the
 * stock). An order with nothing left to make is closed.
 */
export async function correctOrder(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; stations?: readonly string[]; unaccept?: unknown; lines?: unknown; now?: number },
): Promise<Ticket | null> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId);
  const open = ticket.lines.filter((l) => l.own && l.doneAt == null);
  if (input.lines != null && !Array.isArray(input.lines)) throw new InputError("Send the dishes to change as a list.", "lines");
  const asked = ((input.lines as unknown[] | null | undefined) ?? []).map((raw) => {
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const line = open.find((l) => l.id === o.lineId);
    if (!line) throw new InputError("That dish isn't open on this display, so it can't be changed here.", "lines");
    if (o.remove === true) return { id: line.id, remove: true as const };
    if (typeof o.qty !== "number" || !Number.isInteger(o.qty) || o.qty < 1 || o.qty > 99)
      throw new InputError("How many is a whole number from 1 to 99.", "lines");
    return { id: line.id, qty: o.qty };
  });
  for (const a of asked) {
    await scope
      .updateTable("kitchen_order_lines")
      .set("remove" in a ? { removed_at: now } : { qty: a.qty })
      .where("id", "=", a.id)
      .execute();
  }
  if (input.unaccept === true) {
    const ids = open.filter((l) => l.acceptedAt != null && !asked.some((a) => a.id === l.id && "remove" in a)).map((l) => l.id);
    if (ids.length) await scope.updateTable("kitchen_order_lines").set({ accepted_at: null }).where("id", "in", ids).execute();
  }
  const left = await scope
    .selectFrom("kitchen_order_lines")
    .select("id")
    .where("order_id", "=", input.orderId)
    .where("removed_at", "is", null)
    .where("done_at", "is", null)
    .executeTakeFirst();
  if (!left) {
    await scope
      .updateTable("kitchen_orders")
      .set({ closed_at: now })
      .where("id", "=", input.orderId)
      .where("closed_at", "is", null)
      .execute();
    return null;
  }
  return one(scope, input.siteId, stations, input.orderId);
}
