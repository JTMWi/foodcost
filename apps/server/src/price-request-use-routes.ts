import type { Hono } from "hono";
import { ConflictError, InputError } from "@foodcost/db";
import { priceChangeImpact, updateIngredient, type PriceChangeIn } from "@foodcost/kitchen";
import { compareAnswers, getRequest } from "@foodcost/requests";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Price requests, phase R4 (ADR 0039): "use these prices". Puts the pack and price a supplier quoted on the price list, for the lines the
 * person picks (the cheapest mix unless they choose). `dryRun` shows what it would do to every recipe and dish first and writes nothing; the
 * real run writes through the price history in one batch (source `import`, because the history table accepts no other new source; it can be undone from Changes) and marks the request, so a second
 * press is refused unless `again` is sent. The supplier of an ingredient changes only with `setSupplier`. This file is the only place that
 * joins price requests and the price list.
 */
export function priceRequestUseRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, changeContext, company } = k;
  app.post("/price-requests/:id/use-prices", async (c) => {
    if (!allowed(c, "request", "write") || !allowed(c, "price", "write")) return refuse(c);
    const input = await body<{ picks?: unknown; dryRun?: unknown; setSupplier?: unknown; again?: unknown }>(c);
    const id = c.req.param("id");
    const ctx = { ...changeContext(c), source: "import" as const };
    const co = await company(c);
    return c.json(
      await run(c, async (s) => {
        const r = await getRequest(s, id);
        if (r.status === "draft" || r.status === "cancelled") throw new InputError("Prices can be used once the request is sent.");
        if (!input.dryRun && r.pricesUsedAt != null && input.again !== true)
          throw new ConflictError(
            `The prices from this request were already used on ${new Date(r.pricesUsedAt).toISOString().slice(0, 10)}. Use them again only if the price list changed since.`,
          );
        const cmp = await compareAnswers(s, id);
        const given =
          input.picks && typeof input.picks === "object"
            ? (input.picks as Record<string, unknown>)
            : (cmp.bestMix?.picks ?? ({} as Record<string, string>));
        const ings = new Map(
          (await s.selectFrom("ingredients").select(["id", "name", "pack_price_cents", "pack_qty", "pack_unit"]).execute()).map((i) => [
            i.id,
            i,
          ]),
        );
        const chosen: { ingredientId: string; vendorId: string; after: PriceChangeIn["after"] }[] = [];
        const leftOut: string[] = [];
        for (const l of cmp.lines) {
          const vendorId = given[l.lineId];
          if (vendorId == null) continue;
          const offer = l.offers.find((o) => o.vendorId === String(vendorId));
          if (!offer || offer.packPriceCents == null || offer.packQty == null || !offer.packUnit)
            throw new InputError(`There is no priced answer for ${l.name} from that supplier.`, "picks");
          if (!l.ingredientId || !ings.has(l.ingredientId)) {
            leftOut.push(l.name);
            continue;
          }
          chosen.push({
            ingredientId: l.ingredientId,
            vendorId: offer.vendorId,
            after: { priceCents: offer.packPriceCents, packQty: offer.packQty, packUnit: offer.packUnit },
          });
        }
        if (!chosen.length)
          throw new InputError("There is nothing to use yet: type in at least one priced answer for an ingredient from the price list.");
        const changes: PriceChangeIn[] = chosen.map((x) => {
          const i = ings.get(x.ingredientId)!;
          return {
            ingredientId: x.ingredientId,
            name: i.name,
            before:
              i.pack_price_cents != null && i.pack_qty && i.pack_unit
                ? { priceCents: i.pack_price_cents, packQty: i.pack_qty, packUnit: i.pack_unit }
                : null,
            after: x.after,
          };
        });
        const impact = await priceChangeImpact(s, changes, co);
        if (input.dryRun) return { ...impact, dryRun: true, leftOut, batchId: null };
        for (const x of chosen)
          await updateIngredient(s, ctx, x.ingredientId, {
            pack: { priceCents: x.after.priceCents, qty: x.after.packQty, unit: x.after.packUnit },
            ...(input.setSupplier === true ? { vendorId: x.vendorId } : {}),
          });
        await s
          .updateTable("price_requests")
          .set({ prices_used_at: ctx.now ?? Date.now() })
          .where("id", "=", id)
          .execute();
        return { ...impact, dryRun: false, leftOut, batchId: ctx.batchId };
      }),
    );
  });
}
