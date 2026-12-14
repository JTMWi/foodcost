import type { CompanyScope } from "@foodcost/db";

/**
 * How a supplier delivered, read from the orders that were closed in a period (supplier statistics, phase 4). Counts only:
 * packs that came in against packs ordered, lines that came short, and the days from "ordered" to the order being closed.
 * An order closed by hand with part of it missing counts with what did come; a cancelled order does not count.
 */
export interface SupplierReliability {
  /** null: orders made without a supplier. */
  vendorId: string | null;
  name: string;
  orders: number;
  lines: number;
  /** Lines of which less came in than was ordered. */
  linesShort: number;
  packsOrdered: number;
  packsReceived: number;
  /** Packs received of packs ordered, in percent (at most 100 per line: more than ordered does not make up for another line). */
  fillPercent: number | null;
  /** Average days between marking an order as ordered and closing it; null when no order says both. */
  averageDays: number | null;
}

const DAY = 86_400_000;
const r1 = (n: number) => Math.round(n * 10) / 10;

export async function supplierReliability(scope: CompanyScope, opts: { from: number; to: number }): Promise<SupplierReliability[]> {
  const orders = await scope
    .selectFrom("purchase_orders")
    .select(["id", "vendor_id", "vendor_name", "ordered_at", "closed_at"])
    .where("status", "=", "received")
    .where("closed_at", ">=", opts.from)
    .where("closed_at", "<", opts.to)
    .orderBy("closed_at")
    .orderBy("id")
    .execute();
  if (!orders.length) return [];
  const lines = await scope
    .selectFrom("purchase_order_lines")
    .select(["order_id", "packs", "received_packs"])
    .where(
      "order_id",
      "in",
      orders.map((o) => o.id),
    )
    .execute();
  const by = new Map<string, SupplierReliability & { days: number[] }>();
  for (const o of orders) {
    const key = o.vendor_id ?? `name:${o.vendor_name.trim().toLowerCase()}`;
    const s =
      by.get(key) ??
      by
        .set(key, {
          vendorId: o.vendor_id,
          name: o.vendor_name,
          orders: 0,
          lines: 0,
          linesShort: 0,
          packsOrdered: 0,
          packsReceived: 0,
          fillPercent: null,
          averageDays: null,
          days: [],
        })
        .get(key)!;
    s.orders++;
    if (o.ordered_at != null && o.closed_at != null && o.closed_at >= o.ordered_at) s.days.push((o.closed_at - o.ordered_at) / DAY);
    for (const l of lines.filter((x) => x.order_id === o.id)) {
      s.lines++;
      if (l.received_packs < l.packs) s.linesShort++;
      s.packsOrdered += l.packs;
      s.packsReceived += Math.min(l.received_packs, l.packs);
    }
  }
  return [...by.values()]
    .map(({ days, ...s }) => ({
      ...s,
      packsOrdered: Math.round(s.packsOrdered * 10_000) / 10_000,
      packsReceived: Math.round(s.packsReceived * 10_000) / 10_000,
      fillPercent: s.packsOrdered > 0 ? r1((s.packsReceived / s.packsOrdered) * 100) : null,
      averageDays: days.length ? r1(days.reduce((t, d) => t + d, 0) / days.length) : null,
    }))
    .sort((x, y) => x.name.localeCompare(y.name));
}
