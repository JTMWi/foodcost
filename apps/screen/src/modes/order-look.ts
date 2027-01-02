import { kitchenLookOf, parseLook, type KitchenLook } from "@foodcost/ui";
import type { Config } from "../api.ts";

/**
 * What a kitchen display follows when it draws its orders: the switches the back office set on this screen (both on unless
 * switched off) and the business's look for kitchen displays (ADR 0047, amendment of 29 Dec 2026: cards or a list, how many
 * across, what a card shows first, the text size, the details a card leaves out). Kept apart from the orders page so the screen's first script can read it
 * without fetching that page.
 */
export interface OrderLook {
  othersLine: boolean;
  timerNumbers: boolean;
  kitchen: KitchenLook;
}
export const lookOf = (config: Pick<Config, "config" | "look">): OrderLook => ({
  othersLine: config.config.othersLine !== false,
  timerNumbers: config.config.timerNumbers !== false,
  kitchen: kitchenLookOf(parseLook(config.look)),
});

/** The classes of the orders' grid and of each card for the look's choices; nothing for the standard ones. */
export const ticketsClass = (k: KitchenLook): string =>
  [
    "sc-tickets",
    k.layout === "list" ? "sc-tickets--list" : "",
    k.layout === "cards" && k.columns ? `sc-tickets--cols-${k.columns}` : "",
    k.text === "normal" ? "" : `sc-tickets--text-${k.text}`,
  ]
    .filter(Boolean)
    .join(" ");
export const ticketClass = (k: KitchenLook): string =>
  ["sc-ticket", k.first === "order" ? "" : `sc-ticket--first-${k.first}`, ...k.hide.map((part) => `sc-ticket--hide-${part}`)]
    .filter(Boolean)
    .join(" ");
