import type { Hono } from "hono";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { getRecipe } from "@foodcost/kitchen";
import { formatTime, isDay, parseTime } from "@foodcost/roster";
import { createTask, giveTask, minutesFromHandsOn, planStarts, taskOfRecipe, updateTask, type TaskView } from "@foodcost/tasks";
import { splitRecipe, type RecipeStep } from "./recipe-parts.ts";
import { type Env, type Kit } from "./route-kit.ts";

const kitchenOn = async (s: CompanyScope, startApp: StartApp) => (await getCompanyApps(s, startApp)).kitchen;
const totals = (steps: { handsOnMin?: number; restMin?: number }[]) => ({
  handsOnMin: steps.reduce((n, s) => n + (s.handsOnMin ?? 0), 0),
  restMin: steps.reduce((n, s) => n + (s.restMin ?? 0), 0),
});

// The task for these steps of a recipe (all of them when `part` is null): made, or brought up to date.
export async function ensureTask(
  s: CompanyScope,
  ctx: ChangeContext,
  viewer: string,
  recipe: { id: string; name: string },
  steps: RecipeStep[],
  part: { from: number; to: number } | null,
  title: string,
  level: unknown,
): Promise<{ task: TaskView; made: boolean }> {
  const minutes = minutesFromHandsOn(totals(steps).handsOnMin);
  const had = await taskOfRecipe(s, recipe.id, viewer, part);
  if (had) {
    // The steps are matched by place, so ticks on a task already given stay with their steps where the text moved on.
    const keep = had.steps.map((st, i) => ({ id: st.id, text: steps[i]?.text ?? "" })).filter((_, i) => i < steps.length);
    const more = steps.slice(had.steps.length).map((st) => ({ text: st.text }));
    return { task: await updateTask(s, ctx, viewer, had.id, { title, minutes, steps: [...keep, ...more] }), made: false };
  }
  const task = await createTask(s, ctx, viewer, {
    title,
    level: level ?? "cook",
    minutes,
    recipeId: recipe.id,
    recipePart: part,
    steps: steps.map((st) => ({ text: st.text })),
  });
  return { task, made: true };
}

export async function loadRecipe(s: CompanyScope, id: unknown, startApp: StartApp) {
  if (!(await kitchenOn(s, startApp)))
    throw new InputError("Food costing is switched off, so there are no recipes to make tasks from.", "recipeId");
  const recipe = await getRecipe(s, String(id ?? ""), { withCosts: false });
  if (!recipe) throw new InputError("That recipe isn't there any more.", "recipeId");
  return { id: recipe.id, name: recipe.name, steps: recipe.steps.filter((st) => st.text.trim()) as RecipeStep[] };
}

/**
 * Tasks made from recipes (ADR 0022, stage 2). The tasks package knows no recipes; this file is the one place that
 * reads a recipe and hands the tasks package a title, steps, a plain recipe id and minutes. It is outside shift
 * planning's files on purpose (`shifts-alone.test.ts`) and works only where food costing is on too.
 * A task from a recipe takes the recipe's hands-on minutes plus 10 %; resting time is not work and is not counted.
 */
export function taskRecipeRoutes(app: Hono<Env>, k: Kit, startApp: StartApp) {
  const { allowed, refuse, run, body, changeContext } = k;

  // The recipes a task can be made from, with the minutes their steps say and the task already made from each.
  app.get("/tasks/recipes", async (c) => {
    if (!allowed(c, "task", "write") || !allowed(c, "recipe", "read")) return refuse(c);
    const level = c.get("member").access.taskLevel;
    const list = await run(c, async (s) => {
      if (!(await kitchenOn(s, startApp))) return [];
      const rows = await s.selectFrom("recipes").select(["id", "name", "steps"]).orderBy("name").orderBy("id").execute();
      const made = await s
        .selectFrom("tasks")
        .select(["id", "recipe_id"])
        .where("recipe_id", "is not", null)
        .where("archived_at", "is", null)
        .execute();
      return rows.map((r) => {
        const steps = r.steps ? (JSON.parse(r.steps) as { handsOnMin?: number; restMin?: number }[]) : [];
        return {
          id: r.id,
          name: r.name,
          steps: steps.length,
          ...totals(steps),
          taskId: made.find((t) => t.recipe_id === r.id)?.id ?? null,
        };
      });
    });
    return c.json({ level, recipes: list });
  });

  // Make the task of a recipe, or bring the one that exists up to date with the recipe's steps and minutes.
  app.post("/tasks/library/from-recipe", async (c) => {
    if (!allowed(c, "task", "write") || !allowed(c, "recipe", "read")) return refuse(c);
    const input = await body<{ recipeId: string; level?: unknown }>(c);
    const ctx = changeContext(c);
    const viewer = c.get("member").access.taskLevel;
    const out = await run(c, async (s) => {
      const recipe = await loadRecipe(s, input.recipeId, startApp);
      return ensureTask(s, ctx, viewer, recipe, recipe.steps, null, recipe.name, input.level);
    });
    return c.json({ ...out, batchId: ctx.batchId }, out.made ? 201 : 200);
  });

  // How a recipe falls into tasks, and when each would start: a break after every step that rests, and after any
  // step the person chose (`split`, step numbers from 1) when the recipe says nothing about resting.
  const planOf = (recipe: { name: string; steps: RecipeStep[] }, splitAfter: unknown, day: string | null, start: string | null) => {
    const parts = splitRecipe(recipe.steps, splitAfter);
    const times = parts.map((p) => ({ minutes: minutesFromHandsOn(p.handsOnMin), restAfter: p.restAfter }));
    if (day != null && !isDay(day)) throw new InputError("Choose a day.", "day");
    const starts = day && start ? planStarts(times, day, parseTime(start, "start")) : null;
    return parts.map((p, i) => ({
      ...p,
      title: parts.length === 1 ? recipe.name : `${recipe.name}: part ${i + 1} of ${parts.length}`,
      minutes: times[i]!.minutes,
      ...(starts ? { day: starts[i]!.day, start: formatTime(starts[i]!.startMin) } : {}),
    }));
  };
  const splitOf = (raw: string | undefined) => (raw ? raw.split(",").map((x) => Number(x)) : []);

  app.get("/tasks/recipes/:id/plan", async (c) => {
    if (!allowed(c, "task", "write") || !allowed(c, "recipe", "read")) return refuse(c);
    const day = c.req.query("day") ?? null;
    const start = c.req.query("start") ?? null;
    const out = await run(c, async (s) => {
      const recipe = await loadRecipe(s, c.req.param("id"), startApp);
      return {
        name: recipe.name,
        steps: recipe.steps.map((st) => st.text),
        parts: planOf(recipe, splitOf(c.req.query("split")), day, start),
      };
    });
    return c.json(out);
  });

  // Gives a recipe's parts to people, each starting after the one before and its rest: one task per part, on one day or the next.
  app.post("/tasks/recipes/:id/plan", async (c) => {
    if (!allowed(c, "task", "write") || !allowed(c, "recipe", "read")) return refuse(c);
    const input = await body<{
      siteId: string;
      day: string;
      start: string;
      split?: unknown;
      staff?: unknown;
      notes?: unknown;
      level?: unknown;
    }>(c);
    const ctx = changeContext(c);
    const viewer = c.get("member").access.taskLevel;
    const out = await run(c, async (s) => {
      const recipe = await loadRecipe(s, c.req.param("id"), startApp);
      const plan = planOf(recipe, Array.isArray(input.split) ? input.split : [], String(input.day ?? ""), String(input.start ?? ""));
      const who = Array.isArray(input.staff) ? input.staff : [];
      const notes = Array.isArray(input.notes) ? input.notes : [];
      const given: { assignmentId: string; taskId: string; day: string; start: string }[] = [];
      for (const [i, p] of plan.entries()) {
        const whole = plan.length === 1;
        const { task } = await ensureTask(
          s,
          ctx,
          viewer,
          recipe,
          recipe.steps.slice(p.from, p.to + 1),
          whole ? null : { from: p.from, to: p.to },
          p.title,
          input.level,
        );
        const assignmentId = await giveTask(s, ctx, {
          taskId: task.id,
          siteId: input.siteId,
          day: p.day,
          start: p.start,
          staffId: typeof who[i] === "string" && who[i] ? who[i] : null,
          note: typeof notes[i] === "string" ? notes[i] : null,
        });
        given.push({ assignmentId, taskId: task.id, day: p.day!, start: p.start! });
      }
      return { given };
    });
    return c.json({ ...out, batchId: ctx.batchId }, 201);
  });
}
