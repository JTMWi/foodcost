import type { OrderSent, SaleClosed, SaleLine } from "./events.ts";
import type { MenuProduct, MenuVersion, SalesChannel } from "./menu-version.ts";

/**
 * A pretend service for the simulator and for tests: one table orders a few dishes from a menu version and pays. It makes the events
 * a real till would send, in the contract's shapes, and nothing else. It signs nothing and is no till: it only exercises the routes.
 */
export interface SimulateOptions {
  /** When the order is sent, epoch milliseconds; the sale closes `minutesToPay` later. */
  at: number;
  /** The booking date of the sale, YYYY-MM-DD. */
  businessDate: string;
  /** A number from 0 up to 1, like Math.random; hand in a fixed one for a test. */
  random: () => number;
  /** Makes a UUID. */
  newId: () => string;
  channel?: SalesChannel;
  /** True: events are marked as training, which Foodcost ignores. */
  training?: boolean;
  label?: string;
  ticketNumber?: string;
  terminalId?: string;
  minutesToPay?: number;
  /** Send the round for later: minutes from `at` when the guests want it (parks it in the kitchen; contract 0.5.0). */
  wantedInMinutes?: number;
  /** How many different dishes at most (1 to 5, default 3). */
  dishes?: number;
}
export interface Service {
  /** Null when nothing ordered goes to the kitchen. */
  order: OrderSent | null;
  sale: SaleClosed;
}

/** A product can be sold by this pretend till: priced by the menu, per piece, on the channel. */
const sellable = (p: MenuProduct, channel: SalesChannel) =>
  !p.openPrice && p.quantityType === "piece" && p.prices.some((x) => x.channel === channel && x.priceCents > 0);

/**
 * One table's order and its sale, or null when the menu holds nothing to sell on the channel. Dishes with a station or a course go
 * to the kitchen in the order; the others (a bottle of water) are only on the sale, which is how the till says "take it from stock now".
 */
export function simulateService(menu: MenuVersion, o: SimulateOptions): Service | null {
  const channel = o.channel ?? "dine_in";
  const pool = menu.products.filter((p) => sellable(p, channel));
  if (pool.length === 0) return null;
  const pick = (n: number) => Math.min(n - 1, Math.floor(o.random() * n));
  const wanted = Math.min(pool.length, 1 + pick(Math.max(1, Math.min(5, o.dishes ?? 3))));
  const left = [...pool];
  const chosen: MenuProduct[] = [];
  while (chosen.length < wanted) chosen.push(left.splice(pick(left.length), 1)[0]!);
  const training = o.training ?? false;
  const orderId = o.newId();
  const orderLines: OrderSent["lines"] = [];
  const saleLines: SaleLine[] = [];
  for (const p of chosen) {
    const quantity = 1 + pick(3);
    const price = p.prices.find((x) => x.channel === channel)!;
    const toKitchen = p.stationId !== null || p.course !== null;
    const orderLineId = toKitchen ? o.newId() : null;
    if (orderLineId) orderLines.push({ lineId: orderLineId, productId: p.id, quantity, note: null });
    saleLines.push({
      lineId: o.newId(),
      productId: p.id,
      code: p.code,
      name: p.name,
      quantity,
      totalCents: quantity * price.priceCents,
      vatCode: price.vatCode,
      orderLineId,
    });
  }
  const totalCents = saleLines.reduce((n, l) => n + l.totalCents, 0);
  const label = o.label ?? `Table ${1 + pick(20)}`;
  return {
    order: orderLines.length
      ? {
          eventId: o.newId(),
          type: "order.sent",
          at: o.at,
          training,
          orderId,
          label,
          note: null,
          ...(o.wantedInMinutes ? { readyAt: o.at + o.wantedInMinutes * 60_000 } : {}),
          lines: orderLines,
        }
      : null,
    sale: {
      eventId: o.newId(),
      type: "sale.closed",
      at: o.at + (o.minutesToPay ?? 40) * 60_000,
      training,
      saleId: o.newId(),
      kind: "sale",
      refundOf: null,
      ticketNumber: o.ticketNumber ?? String(1 + pick(9999)),
      businessDate: o.businessDate,
      channel,
      terminalId: o.terminalId ?? "simulator",
      staffId: null,
      lines: saleLines,
      totalCents,
      payments: [{ method: o.random() < 0.5 ? "card" : "cash", amountCents: totalCents }],
    },
  };
}
