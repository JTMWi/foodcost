import type { Schema } from "./check.ts";

/**
 * What the kitchen tells the till, asked by the till now and then: which products are sold out, and how far the orders are that are
 * open or were finished in the last hours. A till shows a server "ready" from this; it never changes a sale because of it.
 */
export const LINE_STATES = ["waiting", "accepted", "done", "out_of_stock", "removed"] as const;
export type LineState = (typeof LINE_STATES)[number];

export interface KitchenState {
  /** When this was read, epoch milliseconds. */
  at: number;
  /** Product ids the kitchen marked as sold out. */
  soldOut: string[];
  orders: KitchenOrderState[];
}
export interface KitchenOrderState {
  /** The id the till gave the order in `order.sent`. */
  orderId: string;
  /** True once every dish is done, taken off or out of stock. */
  closed: boolean;
  /** Optional (0.5.0). The round was sent with `readyAt` and waits: when the kitchen starts it by itself, epoch ms. Absent when it is not parked. */
  parkedUntil?: number;
  lines: {
    lineId: string;
    state: LineState;
    /** Minutes of extra wait the kitchen announced; 0: none. */
    extraMinutes: number;
  }[];
}

export const kitchenStateSchema: Schema = {
  $id: "https://github.com/JTMWi/foodcost/till-contract/kitchen-state.json",
  title: "KitchenState",
  type: "object",
  additionalProperties: false,
  required: ["at", "soldOut", "orders"],
  properties: {
    at: { type: "integer", minimum: 0 },
    soldOut: { type: "array", items: { type: "string", minLength: 1, maxLength: 64 } },
    orders: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["orderId", "closed", "lines"],
        properties: {
          orderId: { type: "string", minLength: 1, maxLength: 64 },
          closed: { type: "boolean" },
          parkedUntil: { type: "integer", minimum: 0 },
          lines: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["lineId", "state", "extraMinutes"],
              properties: {
                lineId: { type: "string", minLength: 1, maxLength: 64 },
                state: { type: "string", enum: LINE_STATES },
                extraMinutes: { type: "integer", minimum: 0 },
              },
            },
          },
        },
      },
    },
  },
};
