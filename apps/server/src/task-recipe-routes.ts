import type { Hono } from "hono";
import { getCompanyApps, taskLevel, type StartApp } from "@foodcost/auth";
import { InputError, type CompanyScope } from "@foodcost/db";
import { getRecipe } from "@foodcost/kitchen";
import { createTask, minutesFromHandsOn, taskOfRecipe, updateTask } from "@foodcost/tasks";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Tasks made from recipes (ADR 0022, stage 2). The tasks package knows no recipes; this file is the one place that
 * reads a recipe and hands the tasks package a title, steps, a plain recipe id and minutes. It is outside shift
 * planning's files on purpose (`shifts-alone.test.ts`) and works only where food costing is on too.
 * A task from a recipe takes the recipe's hands-on minutes plus 10 %; resting time is not work and is not counted.
 */
export function taskRecipeRoutes(app: Hono<Env>, k: Kit, startApp: StartApp) {
  const { allowed, refuse, run, body, changeContext } = k;

  const kitchenOn = async (s: CompanyScope) => (await getCompanyApps(s, startApp)).kitchen;
  const totals = (steps: { handsOnMin?: number; restMin?: number }[]) => ({
    handsOnMin: steps.reduce((n, s) => n + (s.handsOnMin ?? 0), 0),
    restMin: steps.reduce((n, s) => n + (s.restMin ?? 0), 0),
  });

  // The recipes a task can be made from, with the minutes their steps say and the task already made from each.
  app.get("/tasks/recipes", async (c) => {
    if (!allowed(c, "task", "write") || !allowed(c, "recipe", "read")) return refuse(c);
    const level = taskLevel(c.get("member").role);
    const list = await run(c, async (s) => {
      if (!(await kitchenOn(s))) return [];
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
    const viewer = taskLevel(c.get("member").role);
    const out = await run(c, async (s) => {
      if (!(await kitchenOn(s)))
        throw new InputError("Food costing is switched off, so there are no recipes to make tasks from.", "recipeId");
      const recipe = await getRecipe(s, String(input.recipeId ?? ""), { withCosts: false });
      if (!recipe) throw new InputError("That recipe isn't there any more.", "recipeId");
      const steps = recipe.steps.filter((st) => st.text.trim());
      const minutes = minutesFromHandsOn(totals(steps).handsOnMin);
      const had = await taskOfRecipe(s, recipe.id, viewer);
      if (had) {
        // The steps are matched by place, so ticks on a task already given stay with their steps where the text moved on.
        const keep = had.steps.map((st, i) => ({ id: st.id, text: steps[i]?.text ?? "" })).filter((_, i) => i < steps.length);
        const more = steps.slice(had.steps.length).map((st) => ({ text: st.text }));
        const task = await updateTask(s, ctx, viewer, had.id, { title: recipe.name, minutes, steps: [...keep, ...more] });
        return { task, made: false };
      }
      const task = await createTask(s, ctx, viewer, {
        title: recipe.name,
        level: input.level ?? "cook",
        minutes,
        recipeId: recipe.id,
        steps: steps.map((st) => ({ text: st.text })),
      });
      return { task, made: true };
    });
    return c.json({ ...out, batchId: ctx.batchId }, out.made ? 201 : 200);
  });
}
