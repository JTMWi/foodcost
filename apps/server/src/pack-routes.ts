import type { Hono } from "hono";
import { addPack, deletePack, listPacks, type ExtraPackInput } from "@foodcost/kitchen";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Other pack sizes of an ingredient (ADR 0030): flour per 1 kg, 5 kg or 10 kg. Anyone who reads the price list sees them (prices only
 * with the cost permission); saving needs the price list's write permission, like barcodes.
 */
export function packRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, changeContext } = k;
  app.get("/packs", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const ingredientId = c.req.query("ingredientId") ?? null;
    return c.json(await run(c, (s) => listPacks(s, { ingredientId, withPrices: allowed(c, "cost", "read") })));
  });
  app.post("/packs", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const input = await body<ExtraPackInput>(c);
    const ctx = changeContext(c);
    const pack = await run(c, (s) => addPack(s, ctx, input));
    return c.json({ ...pack, batchId: ctx.batchId }, 201);
  });
  app.delete("/packs/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => deletePack(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
}
