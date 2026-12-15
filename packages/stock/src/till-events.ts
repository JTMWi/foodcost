import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import {
  eventSchemas,
  problems,
  saleFaults,
  type OrderChanged,
  type OrderSent,
  type SaleClosed,
  type TillEvent,
} from "@foodcost/till-contract";
import { bookOrder } from "./kitchen-orders.ts";
import { recordUsage } from "./usage.ts";

/**
 * What our own till tells Foodcost (ADR 0011), one event at a time, in the till contract's shape:
 *
 * - `order.sent` books a kitchen order, exactly like front of house booking one by hand: the kitchen displays show it, and a dish
 *   marked done there is booked as sold (stock moves at that moment, John's choice of 15 Dec 2026).
 * - `order.changed` changes or takes off dishes the kitchen has not made yet.
 * - `sale.closed` is kept as a `till.sale` event: a management figure, to be checked against the till's Z report. Its lines that
 *   never went to the kitchen (no `orderLineId`) are booked as sold now; the others were, or will be, by the kitchen.
 *
 * Every event carries the till's own id, so one that arrives twice is recorded once. A training event is ignored whole. Nothing
 * here is fiscal: the signed record of a sale lives in the till.
 */
export const TILL_SALE_EVENT = "till.sale";

export interface TillEventResult {
  eventId: string | null;
  status: "recorded" | "duplicate" | "ignored" | "refused";
  reason: string | null;
}
export interface TillSource {
  siteId: string;
  deviceId: string;
}

const refused = (eventId: string | null, reason: string): TillEventResult => ({ eventId, status: "refused", reason });

async function orderSent(scope: CompanyScope, from: TillSource, e: OrderSent, now: number): Promise<TillEventResult> {
  const known = await scope.selectFrom("kitchen_orders").select(["id", "site_id"]).where("id", "=", e.orderId).executeTakeFirst();
  if (known) return { eventId: e.eventId, status: "duplicate", reason: null };
  if (new Set(e.lines.map((l) => l.lineId)).size !== e.lines.length) return refused(e.eventId, "A line id is in the order twice.");
  const taken = await scope
    .selectFrom("kitchen_order_lines")
    .select("id")
    .where(
      "id",
      "in",
      e.lines.map((l) => l.lineId),
    )
    .executeTakeFirst();
  if (taken) return refused(e.eventId, "A line id of this order belongs to another order.");
  try {
    await bookOrder(scope, {
      id: e.orderId,
      siteId: from.siteId,
      label: e.label,
      note: e.note,
      lines: e.lines.map((l) => ({ id: l.lineId, menuItemId: l.productId, qty: l.quantity, note: l.note })),
      userId: null,
      // A till whose clock runs ahead can't book an order in the future.
      now: Math.min(e.at, now),
    });
  } catch (err) {
    if (err instanceof InputError) return refused(e.eventId, err.message);
    throw err;
  }
  return { eventId: e.eventId, status: "recorded", reason: null };
}

async function orderChanged(scope: CompanyScope, from: TillSource, e: OrderChanged): Promise<TillEventResult> {
  const order = await scope
    .selectFrom("kitchen_orders")
    .select("id")
    .where("id", "=", e.orderId)
    .where("site_id", "=", from.siteId)
    .executeTakeFirst();
  if (!order) return refused(e.eventId, "That order was never sent to this site's kitchen.");
  const lines = await scope
    .selectFrom("kitchen_order_lines")
    .select(["id", "done_at", "removed_at"])
    .where("order_id", "=", order.id)
    .execute();
  let late = 0;
  for (const want of e.lines) {
    const line = lines.find((l) => l.id === want.lineId);
    if (!line) return refused(e.eventId, "A line of this change is not part of that order.");
    // A dish the kitchen already made is sold stock: the till corrects it with a refund, the kitchen with "sent back".
    if (line.done_at != null) late++;
  }
  for (const want of e.lines) {
    const line = lines.find((l) => l.id === want.lineId)!;
    if (line.done_at != null || line.removed_at != null) continue;
    await scope
      .updateTable("kitchen_order_lines")
      .set(want.quantity === 0 ? { removed_at: e.at } : { qty: want.quantity })
      .where("id", "=", line.id)
      .execute();
  }
  const left = await scope
    .selectFrom("kitchen_order_lines")
    .select("id")
    .where("order_id", "=", order.id)
    .where("removed_at", "is", null)
    .where("done_at", "is", null)
    .executeTakeFirst();
  if (!left)
    await scope.updateTable("kitchen_orders").set({ closed_at: e.at }).where("id", "=", order.id).where("closed_at", "is", null).execute();
  return {
    eventId: e.eventId,
    status: "recorded",
    reason: late ? `${late} of these dishes were already made, so they were left as they are.` : null,
  };
}

async function saleClosed(scope: CompanyScope, from: TillSource, e: SaleClosed, now: number): Promise<TillEventResult> {
  const faults = saleFaults(e);
  if (faults.length) return refused(e.eventId, `${faults[0]}.`);
  await scope
    .insertInto("events", {
      id: e.eventId,
      site_id: from.siteId,
      device_id: from.deviceId,
      device_seq: null,
      user_id: null,
      type: TILL_SALE_EVENT,
      business_date: e.businessDate,
      training: 0,
      payload: JSON.stringify({
        saleId: e.saleId,
        kind: e.kind,
        refundOf: e.refundOf,
        ticketNumber: e.ticketNumber,
        channel: e.channel,
        terminalId: e.terminalId,
        staffId: e.staffId,
        lines: e.lines,
        totalCents: e.totalCents,
        payments: e.payments,
      }),
      at: e.at,
      recorded_at: now,
    })
    .execute();
  // A refund moves no stock by itself: whether the dish came back to be thrown away is for the kitchen to say ("sent back").
  if (e.kind !== "sale") return { eventId: e.eventId, status: "recorded", reason: null };
  const direct = e.lines.filter((l) => l.productId !== null && l.orderLineId === null);
  const dishes = direct.length
    ? await scope
        .selectFrom("menu_items")
        .select(["id", "quantity_type"])
        .where(
          "id",
          "in",
          direct.map((l) => l.productId!),
        )
        .execute()
    : [];
  let skipped = 0;
  for (const l of direct) {
    const dish = dishes.find((d) => d.id === l.productId);
    // A product sold by weight or volume is not "so many portions": its stock is counted, not worked out from sales.
    if (!dish || dish.quantity_type !== "piece") {
      skipped++;
      continue;
    }
    try {
      await recordUsage(scope, {
        kind: "sold",
        menuItemId: dish.id,
        qty: l.quantity,
        siteId: from.siteId,
        userId: null,
        staffId: e.staffId,
        deviceId: from.deviceId,
        channel: e.channel,
        eventId: l.lineId,
        at: e.at,
      });
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      skipped++;
    }
  }
  return {
    eventId: e.eventId,
    status: "recorded",
    reason: skipped ? `${skipped} of the lines could not be taken from stock.` : null,
  };
}

/**
 * Records one event of a till. `raw` is whatever the till sent: it is checked against the contract first, so nothing that does not
 * fit is acted on. Call it in a company transaction of its own per event, so one refused event never undoes another.
 */
export async function recordTillEvent(
  scope: CompanyScope,
  from: TillSource,
  raw: unknown,
  now: number = Date.now(),
): Promise<TillEventResult> {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const eventId = typeof o.eventId === "string" ? o.eventId.slice(0, 64) : null;
  const schema = typeof o.type === "string" && Object.hasOwn(eventSchemas, o.type) ? eventSchemas[o.type as TillEvent["type"]] : null;
  if (!schema) return refused(eventId, "This server does not know that kind of event.");
  const wrong = problems(schema, raw);
  if (wrong.length) return refused(eventId, `${wrong[0]!.path} ${wrong[0]!.message}.`);
  const e = raw as TillEvent;
  if (e.training) return { eventId: e.eventId, status: "ignored", reason: null };
  if (e.type === "order.sent") return orderSent(scope, from, e, now);
  // An event that is not an order is recorded under its own id: the same id again is the same event.
  if (await scope.selectFrom("events").select("id").where("id", "=", e.eventId).executeTakeFirst())
    return { eventId: e.eventId, status: "duplicate", reason: null };
  if (e.type === "sale.closed") return saleClosed(scope, from, e, now);
  const done = await orderChanged(scope, from, e);
  if (done.status === "recorded")
    await scope
      .insertInto("events", {
        id: e.eventId,
        site_id: from.siteId,
        device_id: from.deviceId,
        device_seq: null,
        user_id: null,
        type: "till.order_changed",
        business_date: null,
        training: 0,
        payload: JSON.stringify({ orderId: e.orderId, lines: e.lines }),
        at: e.at,
        recorded_at: now,
      })
      .execute();
  return done;
}
