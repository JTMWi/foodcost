import type { Hono } from "hono";
import { recipeFacts, type RecipeFacts } from "@foodcost/kitchen";
import {
  addEntry,
  addSlot,
  changeEntry,
  copyDay,
  copyWeek,
  ensureSlots,
  getWeek,
  removeEntry,
  removeSlot,
  renameSlot,
  type EntryInput,
} from "@foodcost/mealplan";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The meal plan (John, 29 Dec): what is cooked for which meal on which day at a site, a week at a time. Whoever reads it sees the allergens of each day,
 * worked out from the recipes; the cost of a dish, a day and the week is added only for someone who may read costs (`cost read`). It plans only: nothing
 * is ordered, made or booked from here. This file is the one place that joins the plan (`@foodcost/mealplan`, on the database alone) to the recipes.
 */
export function mealPlanRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;

  // The meals of the business (Lunch and Dinner to start): needs no site.
  app.get("/mealplan/slots", async (c) => {
    if (!allowed(c, "mealplan", "read")) return refuse(c);
    return c.json(await run(c, (s) => ensureSlots(s)));
  });

  app.get("/mealplan/week", async (c) => {
    if (!allowed(c, "mealplan", "read")) return refuse(c);
    const withCosts = allowed(c, "cost", "read");
    const answer = await run(c, async (s) => {
      const slots = await ensureSlots(s);
      const week = await getWeek(s, c.req.query("siteId"), c.req.query("from"));
      const facts = await recipeFacts(
        s,
        week.entries.flatMap((e) => (e.recipeId ? [e.recipeId] : [])),
        { withCosts },
      );
      return { week, slots, facts };
    });
    return c.json(weekAnswer(answer.week, answer.slots, answer.facts, withCosts));
  });

  app.post("/mealplan/entries", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<EntryInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => addEntry(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/mealplan/entries/:id", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<EntryInput>(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => changeEntry(s, ctx, c.req.param("id"), input))))
      return c.json({ error: "That dish isn't in the plan any more." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/mealplan/entries/:id", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => removeEntry(s, ctx, c.req.param("id")))))
      return c.json({ error: "That dish isn't in the plan any more." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
  app.post("/mealplan/copy-day", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; from?: unknown; to?: unknown }>(c);
    const ctx = changeContext(c);
    const done = await run(c, (s) => copyDay(s, ctx, input));
    return c.json({ ...done, batchId: ctx.batchId });
  });
  app.post("/mealplan/copy-week", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; from?: unknown; to?: unknown }>(c);
    const ctx = changeContext(c);
    const done = await run(c, (s) => copyWeek(s, ctx, input));
    return c.json({ ...done, batchId: ctx.batchId });
  });

  app.post("/mealplan/slots", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    const ctx = changeContext(c);
    const id = await run(c, async (s) => {
      await ensureSlots(s);
      return addSlot(s, ctx, input);
    });
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/mealplan/slots/:id", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => renameSlot(s, ctx, c.req.param("id"), input))))
      return c.json({ error: "That meal isn't here any more." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/mealplan/slots/:id", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => removeSlot(s, ctx, c.req.param("id"))))) return c.json({ error: "That meal isn't here any more." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
}

type Week = Awaited<ReturnType<typeof getWeek>>;

/** The week with each dish's allergens and (for a reader of costs) its cost, and a line per day and for the week. Money is whole cents. */
function weekAnswer(week: Week, slots: { id: string; name: string }[], facts: Map<string, RecipeFacts>, withCosts: boolean) {
  const entries = week.entries.map((e) => {
    const f = e.recipeId ? facts.get(e.recipeId) : undefined;
    const costCents = withCosts && f?.perServingCents != null ? Math.round(f.perServingCents * e.servings) : null;
    return {
      ...e,
      // A recipe that is gone has no allergens to name: it is "not checked" rather than free of anything.
      allergens: e.recipeId ? { contains: f?.contains ?? [], mayContain: f?.mayContain ?? [], notChecked: f ? f.notChecked : true } : null,
      ...(withCosts ? { costCents, costIncomplete: e.recipeId ? !f || f.incomplete === true || f.perServingCents == null : false } : {}),
    };
  });
  const days = week.days.map((day) => {
    const of = entries.filter((e) => e.day === day);
    const contains = new Set<string>();
    const mayContain = new Set<string>();
    let notChecked = false;
    for (const e of of) {
      if (!e.allergens) continue;
      for (const a of e.allergens.contains) contains.add(a);
      for (const a of e.allergens.mayContain) mayContain.add(a);
      if (e.allergens.notChecked) notChecked = true;
    }
    for (const a of contains) mayContain.delete(a);
    return {
      day,
      dishes: of.length,
      allergens: { contains: [...contains].sort(), mayContain: [...mayContain].sort(), notChecked },
      ...(withCosts
        ? {
            costCents: of.reduce((sum, e) => sum + (e.costCents ?? 0), 0),
            costIncomplete: of.some((e) => "costIncomplete" in e && e.costIncomplete),
          }
        : {}),
    };
  });
  return {
    siteId: week.siteId,
    from: week.from,
    slots,
    entries,
    days,
    ...(withCosts
      ? {
          costCents: days.reduce((sum, d) => sum + (("costCents" in d ? d.costCents : 0) ?? 0), 0),
          costIncomplete: days.some((d) => "costIncomplete" in d && d.costIncomplete),
        }
      : {}),
  };
}
