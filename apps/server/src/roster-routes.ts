import type { Hono } from "hono";
import {
  addShifts,
  copyWeek,
  getShift,
  holidaysBetween,
  listNeeds,
  listTemplates,
  removeTemplate,
  saveTemplate,
  setNeeds,
  shortDays,
  useTemplate,
  listShifts,
  listTimeOff,
  marksBetween,
  openRequests,
  pendingChanges,
  publishChecked,
  rangeOf,
  removeShift,
  restoreShift,
  scopeOf,
  updateShift,
  weekHours,
  weekLabour,
  getMarkups,
  setMarkups,
  getSiteBudget,
  setWeekSales,
  labourCsv,
  labourReport,
  mondayOf,
  addDays,
  setSiteBudget,
  dayOf,
  mayPlan,
  withTeam,
  myTeamIds,
  type ShiftInput,
} from "@foodcost/roster";
import { ConflictError, InputError } from "@foodcost/db";
import { todayOf } from "@foodcost/staff";
import { planGuard } from "./plan-guard.ts";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The working roster (ADR 0019): the shifts planners make, move and take off, and the publish that tells
 * staff. Reading needs `roster read`, planning `roster write`, publishing `roster publish`. These are the
 * planners' answers, drafts included; what a person sees of their own shifts is another route.
 */
export function rosterRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body, company } = k;
  const guard = planGuard(k);

  app.get("/roster", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const siteId = c.req.query("siteId") || null;
    const { country } = await company(c);
    return c.json({
      from,
      to,
      shifts: await run(c, (s) => listShifts(s, { from, to, siteId })),
      holidays: holidaysBetween(country, from, to),
      // Needs are per site, so days are short only when one site is asked for.
      short: siteId ? await run(c, (s) => shortDays(s, { siteId, from, to })) : [],
      // What people said and asked about these days. Their notes are for planners only.
      ...(await run(c, async (s) => {
        const notes = allowed(c, "roster", "write");
        const marks = await marksBetween(s, from, to);
        const timeOff = (await listTimeOff(s, { from, to })).filter((r) => r.status !== "refused");
        const ids = (await listShifts(s, { from, to, siteId })).filter((x) => x.staffId === null).map((x) => x.id);
        // Everything that waits for a planner's answer, whatever days are on the screen.
        const today = new Date().toISOString().slice(0, 10);
        const waiting = (await openRequests(s)).length + (await listTimeOff(s, { from: today })).filter((r) => r.status === "asked").length;
        return {
          waiting,
          requests: await openRequests(s, ids),
          marks: notes ? marks : marks.map((m) => ({ ...m, note: null })),
          timeOff: notes ? timeOff : timeOff.map((r) => ({ ...r, note: null, answer: null })),
        };
      })),
    });
  });
  /**
   * What the week a day is in costs in wages at one site, an estimate worked out here: totals only, never a wage (labour plan, phase 1).
   * Someone without `hr read` gets money only for totals over three or more paid people.
   */
  app.get("/roster/labour", async (c) => {
    if (!allowed(c, "labour", "read")) return refuse(c);
    const day = dayOf(c.req.query("day"), "day");
    const siteId = c.req.query("siteId");
    if (!siteId) throw new InputError("Choose a site.", "siteId");
    const showSmall = allowed(c, "hr", "read");
    const userId = c.get("member").userId;
    const team = c.req.query("team") === "1";
    return c.json(await run(c, async (s) => weekLabour(s, day, { siteId, showSmall, staffIds: team ? await myTeamIds(s, userId) : null })));
  });
  /** The mark-ups per kind of contract, in percent. Reading needs `labour read`; typing them also `settings write`. */
  app.get("/roster/labour/markups", async (c) => {
    if (!allowed(c, "labour", "read")) return refuse(c);
    return c.json({ markups: await run(c, (s) => getMarkups(s)), mayChange: allowed(c, "settings", "write") });
  });
  app.put("/roster/labour/markups", async (c) => {
    if (!allowed(c, "labour", "read") || !allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ markups?: unknown }>(c);
    return c.json({ markups: await run(c, (s) => setMarkups(s, input.markups)) });
  });
  /** Labour against sales for the last finished week, per site: what the back office overview says (labour plan, phase 3). Totals only. */
  app.get("/roster/labour/last-week", async (c) => {
    if (!allowed(c, "labour", "read")) return refuse(c);
    const monday = mondayOf(new Date().toISOString().slice(0, 10));
    const week = addDays(monday, -7);
    const lines = await run(c, (s) => labourReport(s, { from: week, to: week, showSmall: allowed(c, "hr", "read") }));
    return c.json({ week, lines });
  });
  /** The same, week by week and site by site, as a file (CSV; `sep=semicolon` for a spreadsheet with a decimal comma). */
  app.get("/roster/labour/export", async (c) => {
    if (!allowed(c, "labour", "read")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const csv = await run(c, (s) =>
      labourCsv(s, {
        from,
        to,
        showSmall: allowed(c, "hr", "read"),
        siteId: c.req.query("siteId") || undefined,
        semicolon: c.req.query("sep") === "semicolon",
      }),
    );
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="labour-${from}-${to}.csv"`);
    return c.body(csv);
  });
  /** The sales of a week at one site, typed by hand (labour plan, phase 3); an empty `cents` takes the figure away. */
  app.put("/roster/labour/sales", async (c) => {
    if (!allowed(c, "labour", "read") || !allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; week?: unknown; cents?: unknown }>(c);
    return c.json({ cents: await run(c, (s) => setWeekSales(s, input.siteId, input.week, input.cents)) });
  });
  /**
   * The weekly limits of one site (plan phase 2): hours for the site, an amount, hours per position and per kind of contract. They only
   * warn; reading needs `labour read`, setting them also `settings write`.
   */
  app.get("/roster/labour/budget", async (c) => {
    if (!allowed(c, "labour", "read")) return refuse(c);
    const siteId = c.req.query("siteId");
    if (!siteId) throw new InputError("Choose a site.", "siteId");
    return c.json({ budget: await run(c, (s) => getSiteBudget(s, siteId)), mayChange: allowed(c, "settings", "write") });
  });
  app.put("/roster/labour/budget", async (c) => {
    if (!allowed(c, "labour", "read") || !allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown } & Record<string, unknown>>(c);
    return c.json({ budget: await run(c, (s) => setSiteBudget(s, input.siteId, input)) });
  });
  /** Planned hours of the week a day is in, per person, against their contract hours. */
  app.get("/roster/hours", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const day = dayOf(c.req.query("day"), "day");
    const withContract = allowed(c, "roster", "compliance");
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
    const { country } = await company(c);
    // A shift a check blocks stops the publish until it is changed or let through (ADR 0020). Someone who plans only some
    // people publishes only the changes in their reach.
    return c.json(
      await run(c, async (s) => {
        let only: string[] | undefined;
        const reach = await withTeam(s, c.get("member").access.plan, userId);
        if (!reach.all) {
          const { from, to } = rangeOf(input.from, input.to);
          const changes = await pendingChanges(s, { siteId: String(input.siteId ?? ""), from, to });
          only = [];
          for (const ch of changes) if (await mayPlan(s, reach, ch.shift)) only.push(ch.shift.id);
        }
        return publishChecked(
          s,
          { ...input, ...(only ? { only } : {}) },
          { userId, country, today: await todayOf(s), productName: k.productName },
        );
      }),
    );
  });
  app.post("/roster/copy-week", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const only = guard.everyoneOnly(c);
    if (only) return only;
    const input = await body<{ siteId?: unknown; from?: unknown; to?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => copyWeek(s, ctx, input))), batchId: ctx.batchId }, 201);
  });

  app.get("/shifts/:id", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json(await run(c, (s) => getShift(s, c.req.param("id"))));
  });
  app.get("/roster/needs", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json({ needs: await run(c, (s) => listNeeds(s, c.req.query("siteId") ?? "")) });
  });
  app.put("/roster/needs", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const only = guard.everyoneOnly(c);
    if (only) return only;
    const input = await body<{ siteId?: unknown; needs?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ needs: await run(c, (s) => setNeeds(s, ctx, input)), batchId: ctx.batchId });
  });

  app.get("/roster/templates", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json({
      templates: await run(c, (s) =>
        listTemplates(s, c.req.query("siteId") || null, { kind: c.req.query("kind"), items: c.req.query("items") === "1" }),
      ),
    });
  });
  app.post("/roster/templates", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const only = guard.everyoneOnly(c);
    if (only) return only;
    const input = await body<{ siteId?: unknown; name?: unknown; from?: unknown; kind?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => saveTemplate(s, ctx, input)), 201);
  });
  app.post("/roster/templates/:id/use", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const only = guard.everyoneOnly(c);
    if (only) return only;
    const input = await body<{ to?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => useTemplate(s, ctx, c.req.param("id"), input))), batchId: ctx.batchId }, 201);
  });
  app.delete("/roster/templates/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const only = guard.everyoneOnly(c);
    if (only) return only;
    const ctx = changeContext(c);
    await run(c, (s) => removeTemplate(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });

  app.post("/shifts", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<ShiftInput & { publish?: unknown }>(c);
    // "Publish on save" tells staff at once, so it needs the right to publish, not only to plan.
    const publishNow = input.publish === true;
    if (publishNow && !allowed(c, "roster", "publish")) return refuse(c);
    const named = [...(Array.isArray(input.staffIds) ? input.staffIds : []), input.staffId].filter(
      (x): x is string => typeof x === "string" && !!x,
    );
    const site = guard.text(input.siteId);
    const position = guard.text(input.positionId);
    const out = await guard.targets(
      c,
      named.length ? named.map((staffId) => ({ siteId: site, positionId: position, staffId })) : [{ siteId: site, positionId: position }],
    );
    if (out) return out;
    const ctx = changeContext(c);
    const userId = c.get("member").userId;
    const { country } = await company(c);
    const answer = await run(c, async (s) => {
      const made = await addShifts(s, ctx, input);
      if (!publishNow) return { ...made, published: null as null | { blocked: number; told: number }, why: null as string | null };
      const rows = made.shifts;
      const days = rows.map((r) => r.day).sort();
      // One site for the whole form; a published shift is told exactly like a published week.
      try {
        const told = await publishChecked(
          s,
          { siteId: rows[0]!.siteId, from: days[0], to: days.at(-1), only: made.ids },
          { userId, country, today: await todayOf(s), productName: k.productName },
        );
        return { ...made, published: { blocked: 0, told: told.new }, why: null };
      } catch (e) {
        // A block leaves the shifts saved as drafts, with the reason, so they can be changed or let through.
        if (e instanceof ConflictError) return { ...made, published: { blocked: 1, told: 0 }, why: e.message };
        throw e;
      }
    });
    // `shift` is the first one made, as the answer was before several people could be named.
    return c.json({ ...answer, shift: answer.shifts[0], batchId: ctx.batchId }, 201);
  });
  app.put("/shifts/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<ShiftInput & { scope?: unknown }>(c);
    const which = scopeOf(input.scope);
    const before = await guard.shifts(c, [c.req.param("id")]);
    if (before) return before;
    if (!c.get("member").access.plan.all) {
      // Where it goes must be in reach too: what the request changes, on top of what the shift has now.
      const now = await run(c, (s) => getShift(s, c.req.param("id")));
      const pick = (v: unknown, old: string | null) => (v === undefined ? old : guard.text(v));
      const after = await guard.targets(c, [
        {
          siteId: pick(input.siteId, now.siteId),
          positionId: pick(input.positionId, now.positionId),
          staffId: pick(input.staffId, now.staffId),
        },
      ]);
      if (after) return after;
    }
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => updateShift(s, ctx, c.req.param("id"), input, which))), batchId: ctx.batchId });
  });
  app.delete("/shifts/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const which = scopeOf(c.req.query("scope"));
    const out = await guard.shifts(c, [c.req.param("id")]);
    if (out) return out;
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => removeShift(s, ctx, c.req.param("id"), which))), batchId: ctx.batchId });
  });
  app.post("/shifts/:id/restore", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.shifts(c, [c.req.param("id")]);
    if (out) return out;
    const ctx = changeContext(c);
    return c.json({ shift: await run(c, (s) => restoreShift(s, ctx, c.req.param("id"))), batchId: ctx.batchId });
  });
}
