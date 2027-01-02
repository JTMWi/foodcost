import type { Schema } from "./check.ts";

/**
 * Ask hooks (contract 0.13.0, Foodcost ADR 0049 phase 3). A business may connect a partner program that the till can ask something
 * while a sale is going on: who is this customer (`lookup`), is there a discount for them (`discount`), may this amount be charged to an
 * account the partner keeps (`payment`). The till never calls a partner itself: it asks Foodcost (`POST /hooks/ask`), Foodcost asks the
 * partner within three seconds, and the answer comes back in this shape.
 *
 * The rule that does not bend: a partner never edits a registered ticket. It can answer a question, propose a whole percentage off the
 * products of the bill (the till applies it as its ordinary discount, and the person can refuse it), or accept or refuse a payment it
 * offers itself. Sums are always worked out again by the till. Every hook fails open: when the partner is late, down or wrong the answer
 * is `unavailable` and the till carries on, except for a hook the owner marked `mustAnswer`, for which the till offers another way.
 */
export const HOOK_KINDS = ["lookup", "discount", "payment"] as const;
export type HookKind = (typeof HOOK_KINDS)[number];

/** What `TillSettings.hooks` says a site can ask. The id is only to be sent back in the ask. */
export interface HookOffer {
  id: string;
  kind: HookKind;
  /** What the person at the till sees on the button, such as "Company account" or "Loyalty card". */
  label: string;
  /** True: the owner wants an answer. A hub does not go on without one (a payment offers other ways instead). */
  mustAnswer: boolean;
}

/** What the till asks. Never a person's details of its own: `query` is only what the person typed or scanned for this hook. */
export interface HookAsk {
  hookId: string;
  /** The card number, room number or code the person typed or scanned; null for a hook that needs none. */
  query: string | null;
  /** The bill as it stands: product codes, how many and the price of one with VAT, in cents. */
  lines: { code: string; name: string; quantity: number; unitPriceCents: number }[];
  /** What the bill comes to, in cents, VAT included. */
  totalCents: number;
  /** True in Training mode; a partner is told, so it never mistakes it for a real sale. */
  training: boolean;
}

export interface HookAnswer {
  hookId: string;
  /** `answered`: the partner answered and the answer follows this contract. `unavailable`: late, down, unsigned, paused or wrong. */
  status: "answered" | "unavailable";
  /** A line for the person to read (a customer's first name, a balance, why a payment was refused); null: nothing to say. */
  text: string | null;
  /** `discount` hooks: a whole percentage from 1 to 100 for each product code of the bill the partner proposes it for. */
  discounts: { code: string; percent: number }[];
  /** `payment` hooks: true when the partner accepts the amount; null for the other kinds and when unavailable. */
  accepted: boolean | null;
  /** `payment` hooks: the partner's own reference for this payment; null when it gave none. */
  reference: string | null;
}

export const hookOfferSchema: Schema = {
  title: "HookOffer",
  type: "object",
  additionalProperties: false,
  required: ["id", "kind", "label", "mustAnswer"],
  properties: {
    id: { type: "string", minLength: 1, maxLength: 64 },
    kind: { type: "string", enum: HOOK_KINDS },
    label: { type: "string", minLength: 1, maxLength: 40 },
    mustAnswer: { type: "boolean" },
  },
};

export const hookAskSchema: Schema = {
  $id: "https://github.com/JTMWi/foodcost/till-contract/hook-ask.json",
  title: "HookAsk",
  type: "object",
  additionalProperties: false,
  required: ["hookId", "query", "lines", "totalCents", "training"],
  properties: {
    hookId: { type: "string", minLength: 1, maxLength: 64 },
    query: { type: ["string", "null"], maxLength: 80 },
    lines: {
      type: "array",
      maxItems: 200,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["code", "name", "quantity", "unitPriceCents"],
        properties: {
          code: { type: "string", minLength: 1, maxLength: 40 },
          name: { type: "string", maxLength: 120 },
          quantity: { type: "number" },
          unitPriceCents: { type: "integer" },
        },
      },
    },
    totalCents: { type: "integer" },
    training: { type: "boolean" },
  },
};

export const hookAnswerSchema: Schema = {
  $id: "https://github.com/JTMWi/foodcost/till-contract/hook-answer.json",
  title: "HookAnswer",
  type: "object",
  additionalProperties: false,
  required: ["hookId", "status", "text", "discounts", "accepted", "reference"],
  properties: {
    hookId: { type: "string", minLength: 1, maxLength: 64 },
    status: { type: "string", enum: ["answered", "unavailable"] },
    text: { type: ["string", "null"], maxLength: 120 },
    discounts: {
      type: "array",
      maxItems: 200,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["code", "percent"],
        properties: { code: { type: "string", minLength: 1, maxLength: 40 }, percent: { type: "integer", minimum: 1, maximum: 100 } },
      },
    },
    accepted: { type: ["boolean", "null"] },
    reference: { type: ["string", "null"], maxLength: 80 },
  },
};

export const sampleHookOffers: HookOffer[] = [
  { id: "hook-loyalty", kind: "discount", label: "Loyalty card", mustAnswer: false },
  { id: "hook-room", kind: "payment", label: "Company account", mustAnswer: true },
];

export const sampleHookAsk: HookAsk = {
  hookId: "hook-loyalty",
  query: "CARD-0042",
  lines: [{ code: "P1", name: "Soup", quantity: 2, unitPriceCents: 650 }],
  totalCents: 1300,
  training: false,
};

export const sampleHookAnswer: HookAnswer = {
  hookId: "hook-loyalty",
  status: "answered",
  text: "Welcome back, Noor",
  discounts: [{ code: "P1", percent: 10 }],
  accepted: null,
  reference: null,
};

/** The answer a hub uses when nothing usable came back. Made here so every till says it the same way. */
export const unavailableAnswer = (hookId: string): HookAnswer => ({
  hookId,
  status: "unavailable",
  text: null,
  discounts: [],
  accepted: null,
  reference: null,
});
