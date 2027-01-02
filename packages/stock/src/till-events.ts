import type { CompanyScope } from "@foodcost/db";
import { InputError, limitReached } from "@foodcost/kitchen";
import {
  cashCountFaults,
  eventSchemas,
  problems,
  saleFaults,
  ticketLiveFaults,
  type CashCounted,
  type ClockPunch,
  type KitchenState,
  type LineState,
  type OrderChanged,
  type OrderReleased,
  type OrderSent,
  type SaleClosed,
  type TillEvent,
} from "@foodcost/till-contract";
import { useGiftCard } from "./gift-cards.ts";
import { bookOrder, parkedUntil, releaseOrder } from "./kitchen-orders.ts";
import { recordUsage } from "./usage.ts";

/**
 * What our own till tells Foodcost (ADR 0011), one event at a time, in the till contract's shape:
 *
 * - `order.sent` books a kitchen order, exactly like front of house booking one by hand: the kitchen displays show it, and a dish
 *   marked done there is booked as sold (stock moves at that moment, John's choice of 15 Dec 2026).
 * - `order.changed` changes or takes off dishes the kitchen has not made yet.
 * - `order.sent` with `readyAt` (contract 0.5.0) parks the round until a little before that time; `order.released` starts it now.
 * - `clock.in` and `clock.out` are handed to the caller's `clock`, so this file knows nothing of shift planning.
 * - `sale.closed` is kept as a `till.sale` event: a management figure, to be checked against the till's Z report. Its lines that
 *   never went to the kitchen (no `orderLineId`) are booked as sold now; the others were, or will be, by the kitchen.
 *
 * Every event carries the till's own id, so one that arrives twice is recorded once. A training event is ignored whole. Nothing
 * here is fiscal: the signed record of a sale lives in the till.
 */
export const TILL_SALE_EVENT = "till.sale";
/** The drawer was counted on the till (contract 0.7.0): a management figure the books can turn into a cash difference. */
export const TILL_CASH_EVENT = "till.cash_counted";

export interface TillEventResult {
  eventId: string | null;
  status: "recorded" | "duplicate" | "ignored" | "refused";
  reason: string | null;
}
export interface TillSource {
  siteId: string;
  deviceId: string;
}

const isClock = (e: TillEvent): e is ClockPunch => e.type === "clock.in" || e.type === "clock.out";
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
      keepToLimit: false,
      // A till whose clock runs ahead can't book an order in the future.
      now: Math.min(e.at, now),
      // A round wanted later is parked; one whose time came while the till was offline is simply made now.
      readyAt: e.readyAt != null && e.readyAt > now ? e.readyAt : undefined,
      // On the wait time screen only when the till said so (contract 0.16.0).
      board: e.board === true,
      boardName: e.board === true ? (e.boardName ?? null) : null,
    });
  } catch (err) {
    if (err instanceof InputError) return refused(e.eventId, err.message);
    throw err;
  }
  return { eventId: e.eventId, status: "recorded", reason: null };
}

async function orderReleased(scope: CompanyScope, from: TillSource, e: OrderReleased, now: number): Promise<TillEventResult> {
  const order = await scope
    .selectFrom("kitchen_orders")
    .select("id")
    .where("id", "=", e.orderId)
    .where("site_id", "=", from.siteId)
    .executeTakeFirst();
  if (!order) return refused(e.eventId, "That order was never sent to this site's kitchen.");
  await releaseOrder(scope, { orderId: order.id, siteId: from.siteId, by: from.deviceId, now });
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

async function cashCounted(scope: CompanyScope, from: TillSource, e: CashCounted, now: number): Promise<TillEventResult> {
  const faults = cashCountFaults(e);
  if (faults.length) return refused(e.eventId, `${faults[0]}.`);
  await scope
    .insertInto("events", {
      id: e.eventId,
      site_id: from.siteId,
      device_id: from.deviceId,
      device_seq: null,
      user_id: null,
      type: TILL_CASH_EVENT,
      business_date: e.businessDate,
      training: 0,
      payload: JSON.stringify({
        countId: e.countId,
        terminalId: e.terminalId,
        staffId: e.staffId,
        expectedCents: e.expectedCents,
        countedCents: e.countedCents,
        differenceCents: e.differenceCents,
        leftInDrawerCents: e.leftInDrawerCents,
        note: e.note,
      }),
      at: e.at,
      recorded_at: now,
    })
    .execute();
  return { eventId: e.eventId, status: "recorded", reason: null };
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
        // A gift card's code is a way to spend money: only its last four characters stay in the record.
        payments: e.payments.map((p) => (p.giftCard ? { ...p, giftCard: p.giftCard.slice(-4) } : p)),
      }),
      at: e.at,
      recorded_at: now,
    })
    .execute();
  // A gift card named on a voucher payment is used up (or given back by a refund), once per payment and event.
  for (const [i, p] of e.payments.entries()) {
    if (p.method !== "voucher" || !p.giftCard) continue;
    await useGiftCard(scope, {
      code: p.giftCard,
      amountCents: p.amountCents,
      back: e.kind !== "sale",
      eventId: `${e.eventId}:${i}`,
      siteId: from.siteId,
      at: e.at,
    });
  }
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
  /** What to do with a clock event, in this same transaction: the caller's, because clocking belongs to shift planning. Without one it is refused. */
  clock?: (scope: CompanyScope, e: ClockPunch) => Promise<TillEventResult>,
): Promise<TillEventResult> {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const eventId = typeof o.eventId === "string" ? o.eventId.slice(0, 64) : null;
  const schema = typeof o.type === "string" && Object.hasOwn(eventSchemas, o.type) ? eventSchemas[o.type as TillEvent["type"]] : null;
  if (!schema) return refused(eventId, "This server does not know that kind of event.");
  const wrong = problems(schema, raw);
  if (wrong.length) return refused(eventId, `${wrong[0]!.path} ${wrong[0]!.message}.`);
  const e = raw as TillEvent;
  if (e.training) return { eventId: e.eventId, status: "ignored", reason: null };
  // A live word about an open ticket (0.14.0): nothing is kept and no stock moves; only partners are told, by the caller, once.
  if (e.type === "ticket.live") {
    const faults = ticketLiveFaults(e);
    return faults.length ? refused(e.eventId, `${faults[0]}.`) : { eventId: e.eventId, status: "recorded", reason: null };
  }
  if (isClock(e)) return clock ? clock(scope, e) : refused(e.eventId, "Clocking in on the till is not counted on this server.");
  if (e.type === "order.sent") return orderSent(scope, from, e, now);
  // An event that is not an order is recorded under its own id: the same id again is the same event.
  if (await scope.selectFrom("events").select("id").where("id", "=", e.eventId).executeTakeFirst())
    return { eventId: e.eventId, status: "duplicate", reason: null };
  if (e.type === "sale.closed") return saleClosed(scope, from, e, now);
  if (e.type === "cash.counted") return cashCounted(scope, from, e, now);
  const done = e.type === "order.released" ? await orderReleased(scope, from, e, now) : await orderChanged(scope, from, e);
  if (done.status === "recorded")
    await scope
      .insertInto("events", {
        id: e.eventId,
        site_id: from.siteId,
        device_id: from.deviceId,
        device_seq: null,
        user_id: null,
        type: e.type === "order.released" ? "till.order_released" : "till.order_changed",
        business_date: null,
        training: 0,
        payload: JSON.stringify(e.type === "order.released" ? { orderId: e.orderId } : { orderId: e.orderId, lines: e.lines }),
        at: e.at,
        recorded_at: now,
      })
      .execute();
  return done;
}

/** How long a finished order stays in what the till is told. */
const TOLD_FOR_MS = 12 * 3_600_000;

/**
 * What the kitchen tells the till (the contract's `KitchenState`): the dishes marked sold out, and the state of each dish of the
 * site's orders that are open or were finished in the last 12 hours. Names and ids only, as everything about the kitchen.
 */
export async function kitchenState(scope: CompanyScope, siteId: string, now: number = Date.now()): Promise<KitchenState> {
  const soldOut = await scope
    .selectFrom("menu_items")
    .select("id")
    .where("sold_out", "=", 1)
    .where("archived_at", "is", null)
    .orderBy("id")
    .execute();
  // A dish whose daily limit is reached is sold out for this site until its next business day.
  const atLimit = await limitReached(scope, { siteId, now });
  const orders = await scope
    .selectFrom("kitchen_orders")
    .select(["id", "closed_at", "ready_at", "released_at"])
    .where("site_id", "=", siteId)
    .where((w) => w.or([w("closed_at", "is", null), w("closed_at", ">", now - TOLD_FOR_MS)]))
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  const lines = orders.length
    ? await scope
        .selectFrom("kitchen_order_lines")
        .select(["id", "order_id", "accepted_at", "done_at", "removed_at", "out_at", "extra_minutes", "plate_minutes"])
        .where(
          "order_id",
          "in",
          orders.map((o) => o.id),
        )
        .orderBy("position")
        .orderBy("id")
        .execute()
    : [];
  const stateOf = (l: (typeof lines)[number]): LineState =>
    l.removed_at != null
      ? "removed"
      : l.done_at != null
        ? "done"
        : l.out_at != null
          ? "out_of_stock"
          : l.accepted_at != null
            ? "accepted"
            : "waiting";
  return {
    at: now,
    soldOut: [...new Set([...soldOut.map((m) => m.id), ...atLimit])].sort(),
    orders: orders.map((o) => {
      const mine = lines.filter((l) => l.order_id === o.id && l.removed_at == null);
      const until = parkedUntil(
        { readyAt: o.ready_at == null ? null : Number(o.ready_at), releasedAt: o.released_at == null ? null : Number(o.released_at) },
        mine.map((l) => ({ plateMinutes: l.plate_minutes, extraMinutes: l.extra_minutes })),
        now,
      );
      return {
        orderId: o.id,
        closed: o.closed_at != null,
        ...(until != null ? { parkedUntil: until } : {}),
        lines: lines
          .filter((l) => l.order_id === o.id)
          .map((l) => ({ lineId: l.id, state: stateOf(l), extraMinutes: l.extra_minutes ?? 0 })),
      };
    }),
  };
}
