import type { Schema } from "./check.ts";

/**
 * What Foodcost answers when the till asks about a gift card (contract 0.8.0). The till sends the code the guest shows in the body of
 * `POST /giftcards/check` (never in an address, so no log keeps it) and learns how much is on the card. It checks nothing else:
 * the card is only used up by the `giftCard` of a `voucher` payment in `sale.closed`.
 */
export interface GiftCardBalance {
  /** The last four characters of the code, to show on screen and print on the receipt. */
  last4: string;
  /** What is left on the card, in cents. */
  balanceCents: number;
  /** When the card stops being valid, epoch milliseconds; null when it does not. */
  expiresAt: number | null;
  /** True when the card can pay now; false for a voided, expired or empty card, with `reason` saying why. */
  usable: boolean;
  reason: string | null;
}

export const giftCardBalanceSchema: Schema = {
  title: "GiftCardBalance",
  type: "object",
  additionalProperties: false,
  required: ["last4", "balanceCents", "expiresAt", "usable", "reason"],
  properties: {
    last4: { type: "string", minLength: 1, maxLength: 4 },
    balanceCents: { type: "integer" },
    expiresAt: { type: ["integer", "null"], minimum: 0 },
    usable: { type: "boolean" },
    reason: { type: ["string", "null"], maxLength: 200 },
  },
};

export const sampleGiftCardBalance: GiftCardBalance = {
  last4: "7K3Q",
  balanceCents: 4000,
  expiresAt: null,
  usable: true,
  reason: null,
};
