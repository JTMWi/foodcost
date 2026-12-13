import type { Hono } from "hono";
import { cancelPlan, createPlan, listPlans, updatePlan, type PlanInput } from "@foodcost/stock";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Production plans (ADR 0031): "make this recipe, this many servings, at this site on this day". Whoever may read stock sees them;
 * planning changes what is ordered, so making, changing or cancelling one needs the same right as ordering (`stock setup`) or tasks
 * (`task write`). They hold no prices.
 */
export function productionRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, changeContext } = k;
  const mayPlan = (c: Parameters<typeof allowed>[0]) => allowed(c, "stock", "setup") || allowed(c, "task", "write");
  app.get("/stock/production", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        listPlans(s, { siteId: c.req.query("site") ?? null, recipeId: c.req.query("recipeId") ?? null, open: c.req.query("open") === "1" }),
      ),
    );
  });
  app.post("/stock/production", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<PlanInput>(c);
    const ctx = changeContext(c);
    const plan = await run(c, (s) => createPlan(s, ctx, input));
    return c.json({ ...plan, batchId: ctx.batchId }, 201);
  });
  app.put("/stock/production/:id", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<PlanInput>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updatePlan(s, ctx, c.req.param("id"), input));
    return c.json({ batchId: ctx.batchId });
  });
  app.post("/stock/production/:id/cancel", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => cancelPlan(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
}
