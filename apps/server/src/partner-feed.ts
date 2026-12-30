import { createHash } from "node:crypto";
import type { CompanyScope } from "@foodcost/db";
import { queuePartnerEvent } from "@foodcost/partners";

/**
 * What partners are told (ADR 0049, phase 1), and the one place that decides which words of an event leave the server. Each message is
 * queued inside the transaction of the thing that happened. A partner gets ids, amounts, products and counts: never a person's name, a
 * table's or guest's label, a note, a staff id, a gift card code or a national number.
 */
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown, max = 80): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A till's event, after Foodcost accepted it as `recorded`. Training events are never passed on; other kinds are not a partner's business. */
export async function tellPartnersOfTillEvent(scope: CompanyScope, siteId: string, raw: unknown, now: number): Promise<number> {
  const e = obj(raw);
  if (e.training === true) return 0;
  const at = num(e.at) ?? now;
  switch (e.type) {
    case "order.sent":
      return queuePartnerEvent(
        scope,
        {
          key: `order.sent:${text(e.orderId, 64)}`,
          event: "order.sent",
          siteId,
          at,
          data: {
            orderId: text(e.orderId, 64),
            readyAt: num(e.readyAt),
            lines: list(e.lines).map((l) => ({ lineId: text(l.lineId, 64), productId: text(l.productId, 64), quantity: num(l.quantity) })),
          },
        },
        now,
      );
    case "sale.closed":
      return queuePartnerEvent(
        scope,
        {
          key: `sale.closed:${text(e.saleId, 64)}`,
          event: "sale.closed",
          siteId,
          at,
          data: {
            saleId: text(e.saleId, 64),
            kind: text(e.kind, 10),
            refundOf: text(e.refundOf, 64),
            ticketNumber: text(e.ticketNumber, 40),
            businessDate: text(e.businessDate, 10),
            channel: text(e.channel, 20),
            totalCents: num(e.totalCents),
            lines: list(e.lines).map((l) => ({
              productId: text(l.productId, 64),
              code: text(l.code, 40),
              name: text(l.name, 120),
              quantity: num(l.quantity),
              totalCents: num(l.totalCents),
              vatCode: text(l.vatCode, 4),
            })),
            payments: list(e.payments).map((p) => ({ method: text(p.method, 12), amountCents: num(p.amountCents) })),
          },
        },
        now,
      );
    case "ticket.live":
      // A live word while a sale is open: the till's own event id is the key, so a resend tells nobody twice. No price, label or note.
      return queuePartnerEvent(
        scope,
        {
          key: `ticket.live:${text(e.eventId, 64)}`,
          event: "ticket.live",
          siteId,
          at,
          data: { ticketId: text(e.ticketId, 64), what: text(e.what, 12), productId: text(e.productId, 64), quantity: num(e.quantity) },
        },
        now,
      );
    case "cash.counted":
      return queuePartnerEvent(
        scope,
        {
          key: `cash.counted:${text(e.countId, 64)}`,
          event: "cash.counted",
          siteId,
          at,
          data: {
            countId: text(e.countId, 64),
            businessDate: text(e.businessDate, 10),
            expectedCents: num(e.expectedCents),
            countedCents: num(e.countedCents),
            differenceCents: num(e.differenceCents),
          },
        },
        now,
      );
    default:
      return 0;
  }
}

/** A kitchen display marked dishes done. The key names the order and the dishes done so far, so a later dish is a new message. */
export async function tellPartnersOrderReady(
  scope: CompanyScope,
  siteId: string,
  ticket: { id: string; lines: { id: string; doneAt: number | null; outAt: number | null }[] },
  lineId: string | null,
  now: number,
): Promise<number> {
  const done = ticket.lines
    .filter((l) => l.doneAt !== null)
    .map((l) => l.id)
    .sort();
  if (done.length === 0) return 0;
  const state = createHash("sha1").update(done.join(",")).digest("hex").slice(0, 12);
  return queuePartnerEvent(
    scope,
    {
      key: `order.ready:${ticket.id}:${state}`,
      event: "order.ready",
      siteId,
      at: now,
      data: {
        orderId: ticket.id,
        lineId,
        doneLines: done.length,
        lines: ticket.lines.length,
        allDone: ticket.lines.every((l) => l.doneAt !== null || l.outAt !== null),
      },
    },
    now,
  );
}
