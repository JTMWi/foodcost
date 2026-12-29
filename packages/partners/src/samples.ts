import { PARTNER_EVENTS, type PartnerEvent } from "./partners.ts";
import { signatureOf } from "./sign.ts";

/*
 * What a partner is shown while it is being built (ADR 0049, phase 2): one made-up message for every event, in exactly the shape a real one
 * has, and a made-up secret to check a signature against. Nothing here is a real business's data. A test keeps the sample's fields in step
 * with what the server really sends, so this and `docs/partners.md` cannot drift from the code.
 */
export const SAMPLE_SECRET = "whsec_sample_0000000000000000000000000000000000000000";
export const SAMPLE_SITE = "site-sample-1";

const AT = 1_798_000_000_000; // a made-up moment (29 Dec 2026)

const DATA: Record<PartnerEvent, Record<string, unknown>> = {
  "order.sent": {
    orderId: "order-sample-1",
    readyAt: null,
    lines: [{ lineId: "line-1", productId: "product-1", quantity: 2 }],
  },
  "order.ready": { orderId: "order-sample-1", lineId: "line-1", doneLines: 1, lines: 2, allDone: false },
  "sale.closed": {
    saleId: "sale-sample-1",
    kind: "sale",
    refundOf: null,
    ticketNumber: "0001",
    businessDate: "2026-12-29",
    channel: "dine_in",
    totalCents: 1300,
    lines: [{ productId: "product-1", code: "P1", name: "Soup", quantity: 2, totalCents: 1300, vatCode: "B" }],
    payments: [{ method: "cash", amountCents: 1300 }],
  },
  "ticket.live": { ticketId: "ticket-sample-1", what: "line_added", productId: "product-1", quantity: 1 },
  "cash.counted": {
    countId: "count-sample-1",
    businessDate: "2026-12-29",
    expectedCents: 25000,
    countedCents: 24950,
    differenceCents: -50,
  },
};

/** The body of one sample message, as the text a partner receives (this exact text is what the signature covers). */
export const sampleBody = (event: PartnerEvent): string =>
  JSON.stringify({ id: `${event}:sample-1`, type: event, at: AT, siteId: SAMPLE_SITE, data: DATA[event] });

/** A whole sample delivery: the headers and the body, signed with `SAMPLE_SECRET` for the moment given. */
export function sampleDelivery(event: PartnerEvent, now = Date.now()) {
  const body = sampleBody(event);
  return {
    headers: {
      "content-type": "application/json",
      "x-foodcost-event": event,
      "x-foodcost-event-id": `${event}:sample-1`,
      "x-foodcost-timestamp": String(now),
      "x-foodcost-signature": signatureOf(SAMPLE_SECRET, now, body),
    },
    body,
  };
}

export const sampleDeliveries = (now = Date.now()) => PARTNER_EVENTS.map((e) => ({ event: e, ...sampleDelivery(e, now) }));
