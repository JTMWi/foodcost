import type { Hono } from "hono";
import {
  addTable,
  addItem,
  addWall,
  addZone,
  listPlan,
  placeMark,
  removeMark,
  updateMark,
  removeItem,
  removeTable,
  removeWall,
  removeZone,
  setZoneTables,
  updateItem,
  updateTable,
  updateWall,
  updateZone,
  type ItemInput,
  type MarkInput,
  type TableInput,
  type WallInput,
} from "@foodcost/floor";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The floor plan (ADR 0037): the zones and tables of a site, with their seats and their place on the plan. Whoever may read the plan
 * sees it (front of house, cooks); drawing and changing it needs `floor write`. No prices, no people.
 */
export function floorRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  app.get("/floor", async (c) => {
    if (!allowed(c, "floor", "read")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return c.json(await run(c, (s) => listPlan(s, siteId, c.req.query("room") || null)));
  });
  app.post("/floor/zones", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; name?: unknown }>(c);
    const id = await run(c, (s) => addZone(s, changeContext(c), { siteId: input.siteId, name: input.name }));
    return c.json({ id }, 201);
  });
  app.patch("/floor/zones/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ name?: unknown; area?: unknown }>(c);
    if (!(await run(c, (s) => updateZone(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That zone is gone." }, 404);
    return c.json({ ok: true });
  });
  app.put("/floor/zones/:id/tables", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<{ tableIds?: unknown }>(c);
    if (!(await run(c, (s) => setZoneTables(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That zone is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/zones/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeZone(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That zone is gone." }, 404);
    return c.json({ ok: true });
  });
  app.post("/floor/tables", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<TableInput>(c);
    const id = await run(c, (s) => addTable(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/tables/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<TableInput>(c);
    if (!(await run(c, (s) => updateTable(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That table is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/tables/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeTable(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That table is gone." }, 404);
    return c.json({ ok: true });
  });
  app.post("/floor/walls", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<WallInput>(c);
    const id = await run(c, (s) => addWall(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/walls/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<WallInput>(c);
    if (!(await run(c, (s) => updateWall(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That wall is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/walls/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeWall(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That wall is gone." }, 404);
    return c.json({ ok: true });
  });
  app.post("/floor/items", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<ItemInput>(c);
    const id = await run(c, (s) => addItem(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/items/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<ItemInput>(c);
    if (!(await run(c, (s) => updateItem(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That piece is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/items/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeItem(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That piece is gone." }, 404);
    return c.json({ ok: true });
  });
  // The kitchen plan (ADR 0037, amendment): a station or a stock location placed on it, and moved.
  app.post("/floor/marks", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<MarkInput>(c);
    const id = await run(c, (s) => placeMark(s, changeContext(c), input));
    return c.json({ id }, 201);
  });
  app.patch("/floor/marks/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    const input = await body<MarkInput>(c);
    if (!(await run(c, (s) => updateMark(s, changeContext(c), c.req.param("id"), input))))
      return c.json({ error: "That one is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/floor/marks/:id", async (c) => {
    if (!allowed(c, "floor", "write")) return refuse(c);
    if (!(await run(c, (s) => removeMark(s, changeContext(c), c.req.param("id"))))) return c.json({ error: "That one is gone." }, 404);
    return c.json({ ok: true });
  });
}
