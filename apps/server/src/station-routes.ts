import type { Hono } from "hono";
import {
  addStation,
  dishStations,
  listStations,
  removeStation,
  renameStation,
  setCategoryStation,
  setDishStation,
} from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Kitchen stations, from the back office (ADR 0029, amendment "stations"): the stations of a site, and which station makes each dish
 * there. Whoever may change screens may change these; the answers carry names and categories, never a price.
 */
export function stationRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  app.get("/stations", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return c.json(
      await run(c, async (s) => ({ stations: await listStations(s, siteId), dishes: siteId ? await dishStations(s, siteId) : [] })),
    );
  });
  app.post("/stations", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; name?: unknown }>(c);
    const id = await run(c, (s) => addStation(s, changeContext(c), { siteId: input.siteId, name: input.name }));
    return c.json({ id }, 201);
  });
  // The two fixed paths come before "/stations/:id", so neither is read as a station's id.
  app.put("/stations/dish", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; menuItemId?: unknown; stationId?: unknown }>(c);
    await run(c, (s) =>
      setDishStation(s, changeContext(c), { siteId: input.siteId, menuItemId: input.menuItemId, stationId: input.stationId }),
    );
    return c.json({ ok: true });
  });
  app.put("/stations/category", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; category?: unknown; stationId?: unknown }>(c);
    const changed = await run(c, (s) =>
      setCategoryStation(s, changeContext(c), { siteId: input.siteId, category: input.category, stationId: input.stationId }),
    );
    return c.json({ changed });
  });
  app.patch("/stations/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    if (!(await run(c, (s) => renameStation(s, changeContext(c), c.req.param("id"), { name: input.name }))))
      return c.json({ error: "That station is gone." }, 404);
    return c.json({ ok: true });
  });
  app.delete("/stations/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await run(c, (s) => removeStation(s, changeContext(c), c.req.param("id")))))
      return c.json({ error: "That station is gone." }, 404);
    return c.json({ ok: true });
  });
}
