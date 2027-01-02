import type { Schema } from "./check.ts";
import { SALES_CHANNELS, VAT_CODES, type SalesChannel, type VatCode } from "./menu-version.ts";

/**
 * What a till tells Foodcost, each as an event with an id the till made (a UUID). Sending an event again changes nothing: the
 * answer says `duplicate`. These are management figures and kitchen work; the fiscal record of a sale is the till's own journal.
 */
interface EventBase {
  /** A UUID made by the till. The same id is the same event. */
  eventId: string;
  /** When it happened on the till, epoch milliseconds. */
  at: number;
  /** True for training mode: Foodcost counts nothing, moves no stock and sends nothing to the kitchen. */
  training: boolean;
}

/** An order (or a further round of one) goes to the kitchen. No price: a kitchen never sees one. */
export interface OrderSent extends EventBase {
  type: "order.sent";
  /** The till's id of this round, a UUID; later events name it. */
  orderId: string;
  /** The table or the name it is for. */
  label: string;
  note: string | null;
  /**
   * Optional (0.5.0). When the guests want this round, epoch milliseconds. The kitchen then keeps it as upcoming and shows it as a
   * normal order a little before this time (the longest minutes to plate of its dishes); a cook or `order.released` can start it
   * earlier. Left out, or in the past: for now. At most a year ahead; displays list the next day.
   */
  readyAt?: number;
  /**
   * Optional (0.16.0). Put this order on the wait time screen (received, being prepared, ready for pickup), the screen that tells guests
   * whose turn it is. Left out = not on it: a till's orders are table service or counter orders unless the person at the till says
   * the guest waits for it. Foodcost gives it the next number of the day; it leaves the screen when someone hands it over.
   */
  board?: boolean;
  /** Optional (0.16.0). The guest's name for the wait time screen; only the first word is shown. Only with `board`. */
  boardName?: string | null;
  lines: OrderLine[];
}
export interface OrderLine {
  /** A UUID; a sale line names it in `orderLineId` so the dish is taken from stock once. */
  lineId: string;
  /** A product id from the menu version. */
  productId: string;
  /** 1 to 99. */
  quantity: number;
  note: string | null;
}

/** A server starts a round that was sent with `readyAt` now: the kitchen shows it as a normal order. Asked again, or for an order that is not parked, nothing changes. */
export interface OrderReleased extends EventBase {
  type: "order.released";
  orderId: string;
}

/** Lines of a sent order change before the kitchen made them: another quantity, or 0 to take the dish off. */
export interface OrderChanged extends EventBase {
  type: "order.changed";
  orderId: string;
  lines: { lineId: string; quantity: number }[];
}

export const PAYMENT_METHODS = ["cash", "card", "voucher", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** A sale or a refund was signed and closed on the till. */
export interface SaleClosed extends EventBase {
  type: "sale.closed";
  /** The till's id of the ticket, a UUID. */
  saleId: string;
  kind: "sale" | "refund";
  /** For a refund: the sale it gives back; null for a sale. */
  refundOf: string | null;
  /** The number printed on the receipt. */
  ticketNumber: string;
  /** The booking date the till counted it on, YYYY-MM-DD. */
  businessDate: string;
  channel: SalesChannel;
  /** The till's own id of the terminal it was made on. */
  terminalId: string;
  /** Foodcost's id of the staff member; null when the till can't tell (the robot user). */
  staffId: string | null;
  lines: SaleLine[];
  /** What the guest paid, VAT included; the sum of the lines. Positive for a refund too: `kind` says which way. */
  totalCents: number;
  /**
   * `giftCard` (optional, 0.8.0): the code of the gift card a `voucher` payment was made with. Foodcost takes the amount off the card once
   * per event; a voucher payment without a code is only counted.
   */
  payments: { method: PaymentMethod; amountCents: number; giftCard?: string }[];
}
export interface SaleLine {
  /** A UUID. */
  lineId: string;
  /** A product id from the menu version; null for something the menu does not hold. */
  productId: string | null;
  code: string;
  name: string;
  /** Pieces, grams or millilitres, as the product's quantity type says. */
  quantity: number;
  /** VAT included. */
  totalCents: number;
  vatCode: VatCode;
  /** The order line this was sent to the kitchen as; null: it never went to the kitchen, so the sale itself takes it from stock. */
  orderLineId: string | null;
}

/**
 * Someone starts or ends work on the till. A registered till must record this; Foodcost counts the same moment for the timesheet, so
 * nobody clocks in twice. A person who is already clocked in (or out) is `refused` with the reason, which the till may show.
 */
export interface ClockPunch extends EventBase {
  type: "clock.in" | "clock.out";
  /** Foodcost's id of the person, from `TillStaff`. */
  staffId: string;
}

/**
 * Optional (0.7.0). The cash in a till's drawer was counted, normally when the day closes. The till works out `expectedCents` from
 * what it opened with, the cash payments, refunds and tips it took, and money put in or taken out; the person counts blind and the
 * difference follows. Foodcost keeps it as a management figure and offers to book a difference in the cash book. It is not a fiscal
 * record and not a Z report.
 */
export interface CashCounted extends EventBase {
  type: "cash.counted";
  /** A UUID made by the till; the books name the booking after it. */
  countId: string;
  /** The booking date the count belongs to, YYYY-MM-DD. */
  businessDate: string;
  terminalId: string;
  /** Foodcost's id of the person who counted; null for the robot user. */
  staffId: string | null;
  /** What the drawer should hold, in cents. */
  expectedCents: number;
  /** What was counted, in cents. */
  countedCents: number;
  /** `countedCents` minus `expectedCents`: negative is short, positive is over. */
  differenceCents: number;
  /** What stays in the drawer as the next day's start, in cents (never more than was counted). */
  leftInDrawerCents: number;
  note: string | null;
}

/**
 * Optional (0.14.0). A live word from the till while a ticket is still open: a sale was started, or a line was added to it. It is told
 * only to partners (Foodcost ADR 0049, phase 4) and is never a fiscal record, never reaches the kitchen and moves no stock. The till
 * sends it on a best-effort basis: a till that cannot send it just carries on, and Foodcost keeps nothing of it. No price, no name, no
 * table label, no note: only which product and how many.
 */
export interface TicketLive extends EventBase {
  type: "ticket.live";
  /** A UUID made by the till for the open ticket; the same ticket keeps the same id until it is closed or dropped. */
  ticketId: string;
  what: "started" | "line_added";
  /** For `line_added`: a product id from the menu version. */
  productId: string | null;
  /** For `line_added`: 1 to 99. */
  quantity: number | null;
}

export type TillEvent = OrderSent | OrderChanged | OrderReleased | SaleClosed | ClockPunch | CashCounted | TicketLive;
export type TillEventType = TillEvent["type"];

/** What a till posts: at most `EVENTS_MAX` events, oldest first. */
export interface EventBatch {
  events: TillEvent[];
}
export const EVENTS_MAX = 100;

/**
 * One answer per event, in the order sent. `recorded` and `duplicate` are both "done, don't send it again"; `ignored` is a training
 * event; `refused` will never be accepted as it is (`reason` says why), so the till keeps it aside instead of retrying.
 */
export interface EventAnswer {
  results: { eventId: string | null; status: "recorded" | "duplicate" | "ignored" | "refused"; reason: string | null }[];
}

const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const id: Schema = { type: "string", pattern: UUID };
const text = (max: number): Schema => ({ type: "string", minLength: 1, maxLength: max });
const textOrNull = (max: number): Schema => ({ type: ["string", "null"], maxLength: max });
const base = { eventId: id, at: { type: "integer", minimum: 0 }, training: { type: "boolean" } } satisfies Record<string, Schema>;

export const orderSentSchema: Schema = {
  title: "OrderSent",
  type: "object",
  additionalProperties: false,
  required: ["eventId", "type", "at", "training", "orderId", "label", "note", "lines"],
  properties: {
    ...base,
    type: { type: "string", const: "order.sent" },
    orderId: id,
    label: text(40),
    note: textOrNull(200),
    readyAt: { type: "integer", minimum: 0 },
    board: { type: "boolean" },
    boardName: textOrNull(40),
    lines: {
      type: "array",
      minItems: 1,
      maxItems: 60,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["lineId", "productId", "quantity", "note"],
        properties: { lineId: id, productId: text(64), quantity: { type: "integer", minimum: 1, maximum: 99 }, note: textOrNull(120) },
      },
    },
  },
};

export const orderReleasedSchema: Schema = {
  title: "OrderReleased",
  type: "object",
  additionalProperties: false,
  required: ["eventId", "type", "at", "training", "orderId"],
  properties: { ...base, type: { type: "string", const: "order.released" }, orderId: id },
};

export const orderChangedSchema: Schema = {
  title: "OrderChanged",
  type: "object",
  additionalProperties: false,
  required: ["eventId", "type", "at", "training", "orderId", "lines"],
  properties: {
    ...base,
    type: { type: "string", const: "order.changed" },
    orderId: id,
    lines: {
      type: "array",
      minItems: 1,
      maxItems: 60,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["lineId", "quantity"],
        properties: { lineId: id, quantity: { type: "integer", minimum: 0, maximum: 99 } },
      },
    },
  },
};

export const saleClosedSchema: Schema = {
  title: "SaleClosed",
  type: "object",
  additionalProperties: false,
  required: [
    "eventId",
    "type",
    "at",
    "training",
    "saleId",
    "kind",
    "refundOf",
    "ticketNumber",
    "businessDate",
    "channel",
    "terminalId",
    "staffId",
    "lines",
    "totalCents",
    "payments",
  ],
  properties: {
    ...base,
    type: { type: "string", const: "sale.closed" },
    saleId: id,
    kind: { type: "string", enum: ["sale", "refund"] },
    refundOf: { type: ["string", "null"], pattern: UUID },
    ticketNumber: text(40),
    businessDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    channel: { type: "string", enum: SALES_CHANNELS },
    terminalId: text(64),
    staffId: textOrNull(64),
    lines: {
      type: "array",
      minItems: 1,
      maxItems: 200,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["lineId", "productId", "code", "name", "quantity", "totalCents", "vatCode", "orderLineId"],
        properties: {
          lineId: id,
          productId: textOrNull(64),
          code: text(40),
          name: text(200),
          quantity: { type: "number", minimum: 0.001, maximum: 1000000 },
          totalCents: { type: "integer", minimum: 0 },
          vatCode: { type: "string", enum: VAT_CODES },
          orderLineId: { type: ["string", "null"], pattern: UUID },
        },
      },
    },
    totalCents: { type: "integer", minimum: 0 },
    payments: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["method", "amountCents"],
        properties: {
          method: { type: "string", enum: PAYMENT_METHODS },
          amountCents: { type: "integer" },
          giftCard: { type: "string", minLength: 8, maxLength: 40 },
        },
      },
    },
  },
};

export const cashCountedSchema: Schema = {
  title: "CashCounted",
  type: "object",
  additionalProperties: false,
  required: [
    "eventId",
    "type",
    "at",
    "training",
    "countId",
    "businessDate",
    "terminalId",
    "staffId",
    "expectedCents",
    "countedCents",
    "differenceCents",
    "leftInDrawerCents",
    "note",
  ],
  properties: {
    ...base,
    type: { type: "string", const: "cash.counted" },
    countId: id,
    businessDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    terminalId: text(64),
    staffId: textOrNull(64),
    expectedCents: { type: "integer", minimum: -100000000000, maximum: 100000000000 },
    countedCents: { type: "integer", minimum: 0, maximum: 100000000000 },
    differenceCents: { type: "integer", minimum: -200000000000, maximum: 100000000000 },
    leftInDrawerCents: { type: "integer", minimum: 0, maximum: 100000000000 },
    note: textOrNull(200),
  },
};

/** The schema of each event, by its `type`. */
function clockPunchSchema(type: ClockPunch["type"]): Schema {
  return {
    title: "ClockPunch",
    type: "object",
    additionalProperties: false,
    required: ["eventId", "type", "at", "training", "staffId"],
    properties: { ...base, type: { type: "string", const: type }, staffId: text(64) },
  };
}

export const ticketLiveSchema: Schema = {
  title: "TicketLive",
  type: "object",
  additionalProperties: false,
  required: ["eventId", "type", "at", "training", "ticketId", "what", "productId", "quantity"],
  properties: {
    ...base,
    type: { type: "string", const: "ticket.live" },
    ticketId: id,
    what: { type: "string", enum: ["started", "line_added"] },
    productId: { type: ["string", "null"], minLength: 1, maxLength: 64 },
    quantity: { type: ["integer", "null"], minimum: 1, maximum: 99 },
  },
};

export const eventSchemas: Record<TillEventType, Schema> = {
  "ticket.live": ticketLiveSchema,
  "order.sent": orderSentSchema,
  "order.changed": orderChangedSchema,
  "order.released": orderReleasedSchema,
  "sale.closed": saleClosedSchema,
  "clock.in": clockPunchSchema("clock.in"),
  "clock.out": clockPunchSchema("clock.out"),
  "cash.counted": cashCountedSchema,
};

/** What a schema can't say about a cash count. */
export function cashCountFaults(c: CashCounted): string[] {
  const out: string[] = [];
  if (c.countedCents - c.expectedCents !== c.differenceCents) out.push("The difference is not what was counted minus what was expected");
  if (c.leftInDrawerCents > c.countedCents) out.push("More is left in the drawer than was counted");
  return out;
}

/** What a schema can't say about a sale. */
export function saleFaults(s: SaleClosed): string[] {
  const out: string[] = [];
  if (s.lines.reduce((n, l) => n + l.totalCents, 0) !== s.totalCents) out.push("The lines do not add up to the total");
  if ((s.kind === "refund") !== (s.refundOf !== null)) out.push("A refund names the sale it gives back, and a sale names none");
  if (new Set(s.lines.map((l) => l.lineId)).size !== s.lines.length) out.push("A line id is in the sale twice");
  return out;
}

/** What a schema can't say about a live ticket word: a line names its product and how many, a start names neither. */
export function ticketLiveFaults(t: TicketLive): string[] {
  const out: string[] = [];
  if (t.what === "line_added" && (t.productId === null || t.quantity === null)) out.push("A line added names its product and how many");
  if (t.what === "started" && (t.productId !== null || t.quantity !== null)) out.push("A sale started names no product");
  return out;
}
