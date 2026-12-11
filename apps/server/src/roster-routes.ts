import type { Hono } from "hono";
import {
  addShift,
  copyWeek,
  getShift,
  listShifts,
  pendingChanges,
  publish,
  rangeOf,
  removeShift,
  restoreShift,
  scopeOf,
  updateShift,
  weekHours,
  dayOf,
  type ShiftInput,
} from "@foodcost/roster";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The working roster (ADR 0019): the shifts planners make, move and take off, and the publish that tells
 * staff. Reading needs `roster read`, planning `roster write`, publishing `roster publish`. These are the
 * planners' answers, drafts included; what a person sees of their own shifts is another route.
 */
export function rosterRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;

  app.get("/roster", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const siteId = c.req.query("siteId") || null;
    return c.json({ from, to, shifts: await run(c, (s) => listShifts(s, { from, to, siteId })) });
  });
  /** Planned hours of the week a day is in, per person, against their contract hours. */
  app.get("/roster/hours", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const day = dayOf(c.req.query("day"), "day");
    const withContract = allowed(c, "roster", "write");
    return c.json(await run(c, (s) => weekHours(s, day, { withContract })));
  });
  /** What a publish of these days would tell staff. */
  app.get("/roster/pending", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const siteId = c.req.query("siteId") ?? "";
    return c.json({ changes: await run(c, (s) => pendingChanges(s, { siteId, from, to })) });
  });
  app.post("/roster/publish", async (c) => {
    if (!allowed(c, "roster", "publish")) return refuse(c);
    const input = await body<{ siteId?: unknown; from?: unknown; to?: unknown }>(c);
    const userId = c.get("member").userId;
    return c.json(await run(c, (s) => publish(s, input, { userId })));
  });
  app.post("/roster/copy-week", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; from?: unknown; to?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => copyWeek(s, ctx, input))), batchId: ctx.batchId }, 201);
  });

  app.get("/shifts/:id", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json(await run(c, (s) => getShift(s, c.req.param("id"))));
  });
  app.post("/shifts", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<ShiftInput>(c);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => addShift(s, ctx, input))), batchId: ctx.batchId }, 201);
  });
  app.put("/shifts/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<ShiftInput & { scope?: unknown }>(c);
    const which = scopeOf(input.scope);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => updateShift(s, ctx, c.req.param("id"), input, which))), batchId: ctx.batchId });
  });
  app.delete("/shifts/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const which = scopeOf(c.req.query("scope"));
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => removeShift(s, ctx, c.req.param("id"), which))), batchId: ctx.batchId });
  });
  app.post("/shifts/:id/restore", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const ctx = changeContext(c);
    return c.json({ shift: await run(c, (s) => restoreShift(s, ctx, c.req.param("id"))), batchId: ctx.batchId });
  });
}
