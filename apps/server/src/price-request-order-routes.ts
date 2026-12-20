import type { Hono } from "hono";
import { ConflictError, InputError } from "@foodcost/db";
import { compareAnswers, getRequest } from "@foodcost/requests";
import { createOrder } from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Draft supplier orders from the answers to a price request (ADR 0039, phase R2), by one press of a button and never by itself. For each
 * supplier chosen (the cheapest mix unless the person picks lines), one draft order at the pack and price that supplier quoted, with the day
 * the prices hold until in its note. Nothing is sent to a supplier and no price on the price list changes. This file is the only place that
 * joins price requests and stock.
 */
export function priceRequestOrderRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  app.post("/price-requests/:id/orders", async (c) => {
    if (!allowed(c, "request", "write") || !allowed(c, "stock", "setup")) return refuse(c);
    const input = await body<{ picks?: unknown; again?: unknown }>(c);
    const userId = c.get("member").userId;
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        const r = await getRequest(s, id);
        if (r.ordersMadeAt != null && input.again !== true)
          throw new ConflictError(
            `Draft orders were already made from this request on ${new Date(r.ordersMadeAt).toISOString().slice(0, 10)}. Make them again only if you deleted them.`,
          );
        const cmp = await compareAnswers(s, id);
        const given =
          input.picks && typeof input.picks === "object"
            ? (input.picks as Record<string, unknown>)
            : (cmp.bestMix?.picks ?? ({} as Record<string, string>));
        const byVendor = new Map<
          string,
          { ingredientId: string; packs: number; packQty: number; packUnit: string; priceCents: number }[]
        >();
        const leftOut: string[] = [];
        for (const l of cmp.lines) {
          const vendorId = given[l.lineId];
          if (vendorId == null) continue;
          const offer = l.offers.find((o) => o.vendorId === String(vendorId));
          if (
            !offer ||
            offer.lineCents == null ||
            offer.packs == null ||
            offer.packQty == null ||
            !offer.packUnit ||
            offer.packPriceCents == null
          )
            throw new InputError(`There is no priced answer for ${l.name} from that supplier.`, "picks");
          if (!l.ingredientId) {
            leftOut.push(l.name);
            continue;
          }
          const list = byVendor.get(offer.vendorId) ?? [];
          list.push({
            ingredientId: l.ingredientId,
            packs: offer.packs,
            packQty: offer.packQty,
            packUnit: offer.packUnit,
            priceCents: offer.packPriceCents,
          });
          byVendor.set(offer.vendorId, list);
        }
        if (!byVendor.size)
          throw new InputError("There is nothing to order yet: type in at least one priced answer for an ingredient from the price list.");
        const orders: { vendorId: string; orderId: string }[] = [];
        for (const [vendorId, lines] of byVendor) {
          const sup = cmp.suppliers.find((x) => x.vendorId === vendorId)!;
          const until = sup.terms.validUntil ? `, prices hold until ${sup.terms.validUntil}` : "";
          const orderId = await createOrder(s, {
            siteId: r.siteId,
            vendorId,
            note: `From price request ${r.number}${until}`,
            lines: lines.map((l) => ({ ingredientId: l.ingredientId, packs: l.packs, packQty: l.packQty, packUnit: l.packUnit })),
            userId,
          });
          // The order line takes the price the supplier quoted for its pack (the price list's price would be another supplier's or an older one).
          for (const l of lines)
            await s
              .updateTable("purchase_order_lines")
              .set({ pack_price_cents: l.priceCents })
              .where("order_id", "=", orderId)
              .where("ingredient_id", "=", l.ingredientId)
              .execute();
          orders.push({ vendorId, orderId });
        }
        await s.updateTable("price_requests").set({ orders_made_at: Date.now() }).where("id", "=", id).execute();
        return { orders, leftOut };
      }),
      201,
    );
  });
}
