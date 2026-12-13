import type { Hono } from "hono";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { giveTask, removeAssignment } from "@foodcost/tasks";
import {
  cancelPlan,
  createPlan,
  finishPlan,
  getPlan,
  listPlans,
  sendShares,
  setPlanAssignment,
  updatePlan,
  type PlanInput,
} from "@foodcost/stock";
import { ensureTask, loadRecipe } from "./task-recipe-routes.ts";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Production plans (ADR 0031): "make this recipe, this many servings, at this site on this day". Whoever may read stock sees them;
 * planning changes what is ordered, so making, changing or cancelling one needs the same right as ordering (`stock setup`) or tasks
 * (`task write`). They hold no prices. A plan given to a person (phase 2) also makes the recipe's task and gives it to them for that day
 * and site; that needs the tasks add-on and `task write`. This file is the one place that joins plans and tasks (stock does not know tasks).
 */
export function productionRoutes(app: Hono<Env>, k: Kit, startApp: StartApp) {
  const { allowed, refuse, run, body, changeContext } = k;
  const mayPlan = (c: Parameters<typeof allowed>[0]) => allowed(c, "stock", "setup") || allowed(c, "task", "write");

  /** Brings the task given for a plan in line with the plan: taken away when the plan is closed or nobody has it, made again when it moved. */
  async function syncTask(s: CompanyScope, ctx: ChangeContext, level: string, planId: string, opts: { close?: boolean } = {}) {
    const plan = await getPlan(s, planId);
    if (plan.assignmentId) {
      const done = await s.selectFrom("task_assignments").select("completed_at").where("id", "=", plan.assignmentId).executeTakeFirst();
      // A task already finished stays as the record of the work.
      if (done?.completed_at != null) return;
      if (done) await removeAssignment(s, ctx, plan.assignmentId);
      await setPlanAssignment(s, ctx, planId, null);
    }
    if (opts.close || !plan.staffId) return;
    const recipe = await loadRecipe(s, plan.recipeId, startApp);
    const { task } = await ensureTask(s, ctx, level, recipe, recipe.steps, null, recipe.name, "cook");
    const assignmentId = await giveTask(s, ctx, {
      taskId: task.id,
      siteId: plan.siteId,
      day: plan.day,
      staffId: plan.staffId,
      note: `Make ${plan.servings} servings${plan.note ? `: ${plan.note}` : ""}`,
    });
    await setPlanAssignment(s, ctx, planId, assignmentId);
  }
  /** Giving a plan to a person needs the tasks add-on and the right to give tasks. */
  async function checkGiving(c: Parameters<typeof allowed>[0], s: CompanyScope) {
    if (!allowed(c, "task", "write")) throw new InputError("You may not give tasks to people.", "staffId");
    if (!(await getCompanyApps(s, startApp)).tasks)
      throw new InputError("Tasks are switched off, so a plan can't be given to a person.", "staffId");
  }

  app.get("/stock/production", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        listPlans(s, {
          siteId: c.req.query("site") ?? null,
          recipeId: c.req.query("recipeId") ?? null,
          open: c.req.query("open") === "1",
          owing: c.req.query("owing") === "1",
        }),
      ),
    );
  });
  app.post("/stock/production", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<PlanInput>(c);
    const ctx = changeContext(c);
    const level = c.get("member").access.taskLevel;
    const plan = await run(c, async (s) => {
      if (input.staffId != null && input.staffId !== "") await checkGiving(c, s);
      const made = await createPlan(s, ctx, input);
      await syncTask(s, ctx, level, made.id);
      return getPlan(s, made.id);
    });
    return c.json({ ...plan, batchId: ctx.batchId }, 201);
  });
  app.put("/stock/production/:id", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<PlanInput>(c);
    const ctx = changeContext(c);
    const level = c.get("member").access.taskLevel;
    await run(c, async (s) => {
      if (input.staffId != null && input.staffId !== "") await checkGiving(c, s);
      const before = await getPlan(s, c.req.param("id"));
      await updatePlan(s, ctx, c.req.param("id"), input);
      // Only what changes the task is followed up: who has it, where and when, and how much.
      const after = await getPlan(s, c.req.param("id"));
      const moved =
        before.staffId !== after.staffId ||
        before.siteId !== after.siteId ||
        before.day !== after.day ||
        before.servings !== after.servings;
      if (moved && (after.staffId || before.assignmentId)) {
        if (after.staffId) await checkGiving(c, s);
        await syncTask(s, ctx, level, after.id);
      }
    });
    return c.json({ batchId: ctx.batchId });
  });
  app.post("/stock/production/:id/cancel", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const ctx = changeContext(c);
    const level = c.get("member").access.taskLevel;
    await run(c, async (s) => {
      await syncTask(s, ctx, level, c.req.param("id"), { close: true });
      await cancelPlan(s, ctx, c.req.param("id"));
    });
    return c.json({ batchId: ctx.batchId });
  });
  // The central kitchen (phase 6): the shares of a batch go to the other sites, out of this site's stock of the recipe and into theirs. Moves stock, so
  // the same right as finishing; a share is sent once (its event ids come from the share), and it can't be undone from the history.
  app.post("/stock/production/:id/send", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ shareId?: unknown }>(c);
    const userId = c.get("member").userId;
    const out = await run(c, (s) =>
      sendShares(s, c.req.param("id"), { onlyShareId: typeof input.shareId === "string" && input.shareId ? input.shareId : null, userId }),
    );
    return c.json(out);
  });
  // Finishing is for whoever counts stock (cooks too): "record" books the servings as made, the other way only closes the plan. The task given for it is left to the person.
  app.post("/stock/production/:id/finish", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ record?: unknown }>(c);
    const ctx = changeContext(c);
    const out = await run(c, async (s) => {
      const usage = await finishPlan(s, ctx, c.req.param("id"), { record: input.record === true, userId: c.get("member").userId });
      return usage;
    });
    return c.json({ usage: out, batchId: ctx.batchId });
  });
}
