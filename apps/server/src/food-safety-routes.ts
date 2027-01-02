import type { Hono } from "hono";
import {
  archivePoint,
  closeIssue,
  correctReading,
  dueNow,
  getSettings,
  listIssues,
  listPoints,
  listReadings,
  readingsTable,
  recordReading,
  savePoint,
  saveSettings,
  type PointInput,
  type ReadingInput,
} from "@foodcost/foodsafety";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/**
 * Food safety, temperature checks (John, 1 Jan 2027). `foodsafety read` sees the places, what is due and the readings; `write` records and corrects a
 * reading and closes an issue; `setup` makes places, sets limits and the business's choices. The whole group closes with the part `apps.foodsafety`
 * (`appsOfPath`). A sensor will record through its own door later; a person's reading is `typed`.
 */
export function foodSafetyRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  const num = (v: string | undefined): number | undefined =>
    v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined;

  app.get("/food-safety/points", async (c) => {
    if (!allowed(c, "foodsafety", "read")) return refuse(c);
    const siteId = c.req.query("site") || undefined;
    return c.json(await run(c, (s) => listPoints(s, { siteId, archived: c.req.query("archived") === "1" })));
  });
  app.post("/food-safety/points", async (c) => {
    if (!allowed(c, "foodsafety", "setup")) return refuse(c);
    const input = await body<PointInput>(c);
    const id = await run(c, (s) => savePoint(s, { ...input, id: undefined }));
    return c.json({ id }, 201);
  });
  app.put("/food-safety/points/:id", async (c) => {
    if (!allowed(c, "foodsafety", "setup")) return refuse(c);
    const input = await body<PointInput>(c);
    await run(c, (s) => savePoint(s, { ...input, id: c.req.param("id") }));
    return c.json({ id: c.req.param("id") });
  });
  app.post("/food-safety/points/:id/archive", async (c) => {
    if (!allowed(c, "foodsafety", "setup")) return refuse(c);
    const input = await body<{ archived?: unknown }>(c);
    await run(c, (s) => archivePoint(s, c.req.param("id"), input.archived !== false));
    return c.json({ ok: true });
  });

  // What is due now at one site: the daily round.
  app.get("/food-safety/due", async (c) => {
    if (!allowed(c, "foodsafety", "read")) return refuse(c);
    const siteId = c.req.query("site");
    if (!siteId) return c.json({ error: "Choose a site." }, 400);
    return c.json(await run(c, (s) => dueNow(s, siteId)));
  });

  app.get("/food-safety/readings", async (c) => {
    if (!allowed(c, "foodsafety", "read")) return refuse(c);
    const opts = {
      pointId: c.req.query("point") || undefined,
      siteId: c.req.query("site") || undefined,
      from: num(c.req.query("from")),
      to: num(c.req.query("to")),
      outOnly: c.req.query("out") === "1",
      limit: num(c.req.query("limit")),
    };
    if (c.req.query("format") === "csv") {
      const table = await run(c, (s) => readingsTable(s, opts));
      return csvOr(c, table, table, "temperatures");
    }
    return c.json(await run(c, (s) => listReadings(s, opts)));
  });
  app.post("/food-safety/readings", async (c) => {
    if (!allowed(c, "foodsafety", "write")) return refuse(c);
    const input = await body<ReadingInput>(c);
    const ctx = changeContext(c);
    const done = await run(c, (s) => recordReading(s, input, { userId: ctx.userId, source: "typed" }));
    return c.json(done, done.again ? 200 : 201);
  });
  app.put("/food-safety/readings/:id", async (c) => {
    if (!allowed(c, "foodsafety", "write")) return refuse(c);
    const input = await body<{ celsius?: unknown; note?: unknown; at?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => correctReading(s, c.req.param("id"), input, ctx.userId)));
  });

  app.get("/food-safety/issues", async (c) => {
    if (!allowed(c, "foodsafety", "read")) return refuse(c);
    return c.json(await run(c, (s) => listIssues(s, { open: c.req.query("open") === "1", limit: num(c.req.query("limit")) })));
  });
  app.post("/food-safety/issues/:id/close", async (c) => {
    if (!allowed(c, "foodsafety", "write")) return refuse(c);
    const input = await body<{ action?: unknown }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => closeIssue(s, c.req.param("id"), input.action, ctx.userId));
    return c.json({ ok: true });
  });

  app.get("/food-safety/settings", async (c) => {
    if (!allowed(c, "foodsafety", "read")) return refuse(c);
    return c.json(await run(c, (s) => getSettings(s)));
  });
  app.put("/food-safety/settings", async (c) => {
    if (!allowed(c, "foodsafety", "setup")) return refuse(c);
    const input = await body<{ mode?: unknown; keepMonths?: unknown }>(c);
    return c.json(await run(c, (s) => saveSettings(s, input)));
  });
}
