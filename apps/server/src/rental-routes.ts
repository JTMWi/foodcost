import type { Hono } from "hono";
import {
  addBlock,
  assetCalendar,
  assetCount,
  checkAvailability,
  deleteAsset,
  getAsset,
  listAssets,
  listBlocks,
  removeBlock,
  saveAsset,
  setArchived,
  type AssetInput,
  type BlockInput,
} from "@foodcost/rental";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Equipment rental, the product RentOut (ADR 0044). Phase 1: the items, their rate cards, blocks that take items out of use, and
 * the question "what is free from here to there". Rental stands alone: this file and the package behind it import nothing of food
 * costing. Whoever may read rental sees the items; what an item is worth and what it costs to rent come with `rental price`, so rental
 * staff get neither. Bookings, hand-over and invoices are the next phases.
 */
export function rentalRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  const prices = (c: Parameters<typeof allowed>[0]) => allowed(c, "rental", "price");
  const asNumber = (v: string | undefined) => (v === undefined || v === "" ? Number.NaN : Number(v));

  app.get("/rental/overview", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const assets = await run(c, (s) => assetCount(s));
    return c.json({ assets, bookings: 0, handoversToday: 0, returnsToday: 0 });
  });

  app.get("/rental/assets", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withPrices = prices(c);
    return c.json(
      await run(c, (s) =>
        listAssets(s, { siteId: c.req.query("siteId") || undefined, archived: c.req.query("archived") === "1", withPrices }),
      ),
    );
  });
  app.post("/rental/assets", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<AssetInput>(c);
    const mayPrice = prices(c);
    const id = await run(c, (s) => saveAsset(s, input, { mayPrice }));
    return c.json({ id }, 201);
  });
  app.get("/rental/assets/:id", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const withPrices = prices(c);
    return c.json(await run(c, (s) => getAsset(s, c.req.param("id"), { withPrices })));
  });
  app.put("/rental/assets/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<AssetInput>(c);
    const mayPrice = prices(c);
    const id = c.req.param("id");
    await run(c, (s) => saveAsset(s, input, { mayPrice }, id));
    return c.json({ id });
  });
  app.post("/rental/assets/:id/archive", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => setArchived(s, c.req.param("id"), true));
    return c.json({ ok: true });
  });
  app.post("/rental/assets/:id/restore", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => setArchived(s, c.req.param("id"), false));
    return c.json({ ok: true });
  });
  app.delete("/rental/assets/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => deleteAsset(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  // What is free for a period (times in milliseconds), and the days of one item.
  app.get("/rental/availability", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const from = asNumber(c.req.query("from"));
    const to = asNumber(c.req.query("to"));
    return c.json(
      await run(c, (s) =>
        checkAvailability(s, { from, to, siteId: c.req.query("siteId") || undefined, category: c.req.query("category") || undefined }),
      ),
    );
  });
  app.get("/rental/assets/:id/calendar", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    const days = c.req.query("days") === undefined ? 31 : asNumber(c.req.query("days"));
    return c.json(await run(c, (s) => assetCalendar(s, c.req.param("id"), c.req.query("from") ?? "", days)));
  });

  app.get("/rental/assets/:id/blocks", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    return c.json(await run(c, (s) => listBlocks(s, c.req.param("id"), { since: Date.now() })));
  });
  app.post("/rental/assets/:id/blocks", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    const input = await body<BlockInput>(c);
    const userId = c.get("member").userId;
    const id = await run(c, (s) => addBlock(s, c.req.param("id"), input, { userId }));
    return c.json({ id }, 201);
  });
  app.delete("/rental/blocks/:id", async (c) => {
    if (!allowed(c, "rental", "write")) return refuse(c);
    await run(c, (s) => removeBlock(s, c.req.param("id")));
    return c.json({ ok: true });
  });
}
