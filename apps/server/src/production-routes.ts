import type { Hono } from "hono";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { isDay, parseTime } from "@foodcost/roster";
import { giveTask, removeAssignment } from "@foodcost/tasks";
import {
  acceptRequest,
  addDays,
  askForBatch,
  cancelPlan,
  closeRequest,
  createPlan,
  finishPlan,
  getPlan,
  listPlans,
  listRequests,
  planUpToPar,
  sendShares,
  suggestPrepPlans,
  setPlanAssignment,
  setPlanParts,
  takeBackShare,
  updatePlan,
  type PlanInput,
  type PlanPart,
  type RequestInput,
} from "@foodcost/stock";
import { ensureTask, loadRecipe, planOf } from "./task-recipe-routes.ts";
import type { Env, Kit } from "./route-kit.ts";

/** What a person asks for when a plan makes tasks (phase 7): where to split the recipe, when it starts, and for each part a person, a day and a time. */
interface TaskSpec {
  /** First part's start, "HH:MM"; the other parts follow after the rests unless a part gives its own. */
  start?: unknown;
  /** Step numbers counted from 1 to split after, besides the steps that rest. */
  split?: unknown;
  parts?: unknown;
}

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
  /** Takes away the tasks made from a plan's parts; a task already finished stays as the record of the work. Returns the parts that stay. */
  async function clearParts(s: CompanyScope, ctx: ChangeContext, plan: { parts: PlanPart[] }): Promise<PlanPart[]> {
    const kept: PlanPart[] = [];
    for (const part of plan.parts) {
      if (!part.assignmentId) continue;
      const row = await s.selectFrom("task_assignments").select("completed_at").where("id", "=", part.assignmentId).executeTakeFirst();
      if (row?.completed_at != null) kept.push(part);
      else if (row) await removeAssignment(s, ctx, part.assignmentId);
    }
    return kept;
  }

  /**
   * Makes the plan's tasks: the recipe split into parts (after every step that rests, and after the steps asked for), each given to
   * its person on its day and time. Times follow the start and the rests unless a part gives its own. Replaces what was made before.
   */
  async function giveParts(s: CompanyScope, ctx: ChangeContext, level: string, planId: string, spec: TaskSpec) {
    const plan = await getPlan(s, planId);
    const recipe = await loadRecipe(s, plan.recipeId, startApp);
    if (!recipe.steps.length) throw new InputError("This recipe has no steps to make tasks from.", "tasks");
    const start = spec.start == null || spec.start === "" ? null : String(spec.start);
    if (start) parseTime(start, "start");
    const suggested = planOf(recipe, spec.split ?? [], plan.day, start);
    const asked = Array.isArray(spec.parts)
      ? (spec.parts as { staffId?: unknown; day?: unknown; start?: unknown; department?: unknown }[])
      : [];
    if (asked.length > suggested.length) throw new InputError("There are more people listed than parts of the recipe.", "tasks");
    const finished = await clearParts(s, ctx, plan);
    const parts: PlanPart[] = [];
    for (const [i, p] of suggested.entries()) {
      const mine = asked[i] ?? {};
      const day = mine.day == null || mine.day === "" ? (p.day ?? plan.day) : String(mine.day);
      if (!isDay(day)) throw new InputError("Choose a day for each part.", "tasks");
      const at = mine.start === undefined ? (p.start ?? null) : mine.start === "" || mine.start === null ? null : String(mine.start);
      if (at) parseTime(at, "start");
      const staffId = typeof mine.staffId === "string" && mine.staffId ? mine.staffId : null;
      const department = typeof mine.department === "string" && mine.department ? mine.department : null;
      const done = finished.find((f) => f.from === p.from && f.to === p.to);
      if (done) {
        parts.push(done);
        continue;
      }
      const whole = suggested.length === 1;
      const { task } = await ensureTask(
        s,
        ctx,
        level,
        recipe,
        recipe.steps.slice(p.from, p.to + 1),
        whole ? null : { from: p.from, to: p.to },
        p.title,
        "cook",
      );
      const assignmentId = await giveTask(s, ctx, {
        taskId: task.id,
        siteId: plan.siteId,
        day,
        start: at,
        staffId,
        department,
        note: `Make ${plan.servings} servings${plan.note ? `: ${plan.note}` : ""}`,
      });
      parts.push({ from: p.from, to: p.to, staffId, department, day, start: at, assignmentId });
    }
    await setPlanParts(s, ctx, planId, parts);
  }
  /** The tasks as they stand, asked for again after the plan moved: same split and people, the days moved with the plan. */
  const specOf = (parts: PlanPart[], days: number): TaskSpec => ({
    start: parts[0]?.start ?? null,
    split: parts.slice(0, -1).map((p) => p.to + 1),
    parts: parts.map((p) => ({ staffId: p.staffId, department: p.department ?? null, day: addDays(p.day, days), start: p.start })),
  });
  const wantsTasks = (input: { tasks?: unknown }) => input.tasks !== undefined;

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
  // Kept-ready recipes below par: what a plan for today would make up (preview), and making those plans (never twice: the plans count).
  app.get("/stock/production/par", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    return c.json({ suggestions: await run(c, (s) => suggestPrepPlans(s, { siteId: c.req.query("site") ?? null })) });
  });
  app.post("/stock/production/par", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const ctx = changeContext(c);
    const made = await run(c, (s) => planUpToPar(s, ctx, { siteId: c.req.query("site") ?? null }));
    return c.json({ made, batchId: ctx.batchId }, 201);
  });
  app.post("/stock/production", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<PlanInput & { tasks?: TaskSpec | null }>(c);
    const ctx = changeContext(c);
    const level = c.get("member").access.taskLevel;
    const plan = await run(c, async (s) => {
      const spec = input.tasks && typeof input.tasks === "object" ? input.tasks : null;
      if (spec || (input.staffId != null && input.staffId !== "")) await checkGiving(c, s);
      const made = await createPlan(s, ctx, spec ? { ...input, staffId: null } : input);
      if (spec) await giveParts(s, ctx, level, made.id, spec);
      else await syncTask(s, ctx, level, made.id);
      return getPlan(s, made.id);
    });
    return c.json({ ...plan, batchId: ctx.batchId }, 201);
  });
  app.put("/stock/production/:id", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<PlanInput & { tasks?: TaskSpec | null }>(c);
    const ctx = changeContext(c);
    const level = c.get("member").access.taskLevel;
    await run(c, async (s) => {
      const spec = input.tasks && typeof input.tasks === "object" ? input.tasks : null;
      if (spec || (input.staffId != null && input.staffId !== "")) await checkGiving(c, s);
      const id = c.req.param("id");
      const before = await getPlan(s, id);
      // Tasks made as parts and a single person are two ways of asking: the one sent replaces the other.
      const single = wantsTasks(input) ? { ...input, staffId: "" } : input;
      await updatePlan(s, ctx, id, single);
      if (wantsTasks(input)) {
        if (before.assignmentId) await syncTask(s, ctx, level, id, { close: true });
        if (spec) await giveParts(s, ctx, level, id, spec);
        else if (before.parts.length) {
          await clearParts(s, ctx, before);
          await setPlanParts(s, ctx, id, null);
        }
        return;
      }
      if (before.parts.length && input.staffId !== undefined) {
        // One person for the whole recipe replaces the parts.
        await clearParts(s, ctx, before);
        await setPlanParts(s, ctx, id, null);
        if ((await getPlan(s, id)).staffId) await syncTask(s, ctx, level, id);
        return;
      }
      if (before.parts.length) {
        const after = await getPlan(s, id);
        const moved =
          before.siteId !== after.siteId || before.day !== after.day || before.servings !== after.servings || before.note !== after.note;
        if (moved) {
          const days = Math.round((Date.parse(`${after.day}T00:00:00Z`) - Date.parse(`${before.day}T00:00:00Z`)) / 86_400_000);
          await giveParts(s, ctx, level, id, specOf(before.parts, days));
        }
        return;
      }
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
      const plan = await getPlan(s, c.req.param("id"));
      if (plan.parts.length) {
        await clearParts(s, ctx, plan);
        await setPlanParts(s, ctx, plan.id, null);
      }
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
  // A send made by mistake is taken back: the same amount returns to the making site and the share waits again. Moves stock, like the send.
  app.post("/stock/production/:id/take-back", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ shareId?: unknown }>(c);
    const userId = c.get("member").userId;
    const out = await run(c, (s) => takeBackShare(s, c.req.param("id"), String(input.shareId ?? ""), { userId }));
    return c.json(out);
  });
  // A site asks another to make a batch for it (central kitchen). Asking is for whoever counts stock at the site that needs it; the answer is the
  // planner's, because a yes makes or grows a plan. An ask moves no stock and is no demand until it is a plan.
  app.get("/stock/production-asks", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        listRequests(s, {
          siteId: c.req.query("site") ?? null,
          recipeId: c.req.query("recipeId") ?? null,
          waiting: c.req.query("waiting") === "1",
        }),
      ),
    );
  });
  app.post("/stock/production-asks", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<RequestInput>(c);
    const ctx = changeContext(c);
    const ask = await run(c, (s) => askForBatch(s, ctx, input));
    return c.json({ ...ask, batchId: ctx.batchId }, 201);
  });
  app.post("/stock/production-asks/:id/accept", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<{ day?: unknown; note?: unknown }>(c);
    const ctx = changeContext(c);
    const level = c.get("member").access.taskLevel;
    const plan = await run(c, async (s) => {
      const { plan, before } = await acceptRequest(s, ctx, c.req.param("id"), input);
      // A plan that was already there got bigger: its tasks say how much to make, so they are made again with the new amount.
      if (before?.parts.length) await giveParts(s, ctx, level, plan.id, specOf(before.parts, 0));
      else if (before?.assignmentId) await syncTask(s, ctx, level, plan.id);
      return getPlan(s, plan.id);
    });
    return c.json({ plan, batchId: ctx.batchId });
  });
  app.post("/stock/production-asks/:id/refuse", async (c) => {
    if (!mayPlan(c)) return refuse(c);
    const input = await body<{ note?: unknown }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => closeRequest(s, ctx, c.req.param("id"), "refused", input.note));
    return c.json({ batchId: ctx.batchId });
  });
  app.post("/stock/production-asks/:id/withdraw", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => closeRequest(s, ctx, c.req.param("id"), "withdrawn"));
    return c.json({ batchId: ctx.batchId });
  });
  // Finishing is for whoever counts stock (cooks too): "record" books the servings as made, the other way only closes the plan. The task given for it is left to the person.
  app.post("/stock/production/:id/finish", async (c) => {
    if (!allowed(c, "stock", "count")) return refuse(c);
    const input = await body<{ record?: unknown; locationId?: string | null }>(c);
    const ctx = changeContext(c);
    const out = await run(c, async (s) => {
      const usage = await finishPlan(s, ctx, c.req.param("id"), {
        record: input.record === true,
        userId: c.get("member").userId,
        locationId: input.locationId || null,
      });
      return usage;
    });
    return c.json({ usage: out, batchId: ctx.batchId });
  });
}
