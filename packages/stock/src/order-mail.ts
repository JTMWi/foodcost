import type { Order } from "./orders.ts";

/**
 * The mail that carries an order to its supplier: plain text, one part per site when orders go out together. Never a price (the
 * supplier knows its own), and nothing about the business but its name and the delivery sites. Mail is English.
 */
export interface OrderMail {
  subject: string;
  body: string;
}

const number = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const packText = (packs: number, qty: number, unit: string) =>
  qty === 1 && unit === "each" ? number(packs) : `${number(packs)} x ${number(qty)} ${unit}`;
/** One line of a mail must never be able to start a new header or a new paragraph from a name someone typed. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export function orderMail(order: Order, from: { business: string; person: string | null }): OrderMail {
  const parts = [order, ...(order.together ?? [])];
  const several = parts.length > 1;
  const linesOf = (o: Order) =>
    o.lines.map((l) => `${packText(l.packs, l.packQty, l.packUnit)}  ${oneLine(l.name)}${l.sku ? ` (${oneLine(l.sku)})` : ""}`);
  const body: string[] = [`Order for ${oneLine(order.vendorName) || "you"}`, ""];
  for (const o of parts) {
    if (several || o.siteName) body.push(`Deliver to: ${oneLine(o.siteName ?? "")}`.trim());
    body.push(...linesOf(o));
    if (o.note) body.push("", oneLine(o.note));
    body.push("");
  }
  body.push("Thank you,", oneLine(from.person ?? "") || oneLine(from.business), ...(from.person ? [oneLine(from.business)] : []));
  const site = !several && order.siteName ? ` for ${oneLine(order.siteName)}` : "";
  return { subject: `Order from ${oneLine(from.business)}${site}`, body: body.join("\n") };
}
