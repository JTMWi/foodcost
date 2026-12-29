import type { Hono } from "hono";
import { getCompanyApps } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { batchesToMake, markMade } from "@foodcost/mealplan";
import { createPlan } from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Meal plan, phase 2 (John, 29 Dec): a week of the plan turned into planned batches by one press of a button and never by itself. For each recipe and day
 * of the week that is not past it makes one planned batch (production plan) with the servings of all the dishes of that recipe that day added up, and marks
 * those dishes, so a second press makes nothing for them. A plan moves no stock and orders nothing; a dish added later is made by the next press.
 * This file is the one place that joins the meal plan to stock.
 */
export function mealPlanWorkRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, changeContext } = k;
  const today = () => new Date().toISOString().slice(0, 10);
  const may = (c: Parameters<typeof allowed>[0]) => allowed(c, "mealplan", "write") && allowed(c, "stock", "setup");

  /** What the button would make, without making anything. */
  app.get("/mealplan/work", async (c) => {
    if (!allowed(c, "mealplan", "read")) return refuse(c);
    return c.json(
      await run(c, async (s) => {
        const apps = await getCompanyApps(s, "kitchen");
        const week = await batchesToMake(s, c.req.query("siteId"), c.req.query("from"), today());
        return {
          may: may(c) && apps.stock,
          stockOn: apps.stock,
          made: week.made,
          plans: week.batches.map((b) => ({ day: b.day, recipeId: b.recipeId, name: b.recipeName, servings: Math.ceil(b.servings) })),
        };
      }),
    );
  });

  app.post("/mealplan/work", async (c) => {
    if (!may(c)) return refuse(c);
    const ctx = changeContext(c);
    const input = await k.body<{ siteId?: unknown; from?: unknown }>(c);
    return c.json(
      await run(c, async (s) => {
        if (!(await getCompanyApps(s, "kitchen")).stock)
          throw new InputError("Switch Stock on under Apps first: planned batches are part of it.");
        const week = await batchesToMake(s, input.siteId, input.from, today());
        const planIds: string[] = [];
        for (const b of week.batches) {
          const plan = await createPlan(s, ctx, {
            recipeId: b.recipeId,
            siteId: week.siteId,
            day: b.day,
            servings: Math.ceil(b.servings),
            note: "From the meal plan",
          });
          await markMade(s, b.entryIds, plan.id);
          planIds.push(plan.id);
        }
        return { planIds, made: planIds.length, batchId: ctx.batchId };
      }),
    );
  });
}
