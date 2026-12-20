import type { Context, Hono } from "hono";
import { plannersOf } from "@foodcost/auth";
import { InputError, type CompanyScope } from "@foodcost/db";
import { myTeam } from "@foodcost/staff";
import {
  addAvailability,
  askForShift,
  askTimeOff,
  listAvailability,
  listTimeOff,
  markSeen,
  myNotices,
  myRoster,
  queuePlannerPushes,
  rangeOf,
  removeAvailability,
  staffOfUser,
  withdrawRequest,
  withdrawTimeOff,
  type AvailabilityInput,
} from "@foodcost/roster";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * What a signed-in person sees and does for themselves (ADR 0019), whatever their role: their published
 * shifts, the open ones they can ask for, when they can work, their days off and what a publish told them.
 * "Me" is the person in the staff list this login is linked to (People, on a person's page); nothing here
 * takes a person's id from the browser.
 */
export function myRoutes(app: Hono<Env>, k: Kit) {
  const { changeContext, run, body } = k;
  const me = async (c: Context<Env>, s: CompanyScope) => {
    const person = await staffOfUser(s, c.get("member").userId);
    if (!person) throw new InputError("Your login isn't linked to a person in the staff list yet. Ask your manager to link it.", "me");
    return person;
  };
  /** The day it is for the person: their phone says, as long as it is within a day of the server's. */
  const todayOf = (c: Context<Env>) => {
    const server = new Date().toISOString().slice(0, 10);
    const said = c.req.query("today") ?? "";
    const near = /^\d{4}-\d{2}-\d{2}$/.test(said) && Math.abs(Date.parse(said) - Date.parse(server)) <= 86_400_000;
    return near ? said : server;
  };

  app.get("/my/roster", async (c) => {
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const today = todayOf(c);
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { me: null };
        return { me: person, from, to, ...(await myRoster(s, person.id, { from, to, today })), notices: await myNotices(s, person.id) };
      }),
    );
  });
  // The person's own managers and team (ADR 0036): names and what each manager decides, nothing else.
  app.get("/my/team", async (c) =>
    c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        return person ? myTeam(s, person.id) : { managers: [], team: [] };
      }),
    ),
  );
  app.post("/my/notices/:id/seen", async (c) => {
    const userId = c.get("member").userId;
    return c.json(await run(c, async (s) => markSeen(s, { eventId: c.req.param("id"), staffId: (await me(c, s)).id, userId })));
  });

  app.post("/my/shift-requests", async (c) => {
    const input = await body<{ shiftId?: unknown }>(c);
    const ctx = changeContext(c);
    const today = todayOf(c);
    // Who plans is read first: memberships are never asked inside the company transaction.
    const planners = await plannersOf(k.db, c.get("member").companyId);
    const request = await run(c, async (s) => {
      const made = await askForShift(s, ctx, (await me(c, s)).id, input.shiftId, { today });
      await queuePlannerPushes(s, planners, { what: "shift", id: made.id });
      return made;
    });
    return c.json({ request }, 201);
  });
  app.delete("/my/shift-requests/:id", async (c) => {
    const ctx = changeContext(c);
    await run(c, async (s) => withdrawRequest(s, ctx, c.req.param("id"), { staffId: (await me(c, s)).id }));
    return c.json({});
  });

  app.get("/my/availability", async (c) => {
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { me: null, availability: [], timeOff: [] };
        return {
          me: person,
          availability: await listAvailability(s, { staffId: person.id }),
          timeOff: await listTimeOff(s, { staffId: person.id }),
        };
      }),
    );
  });
  app.post("/my/availability", async (c) => {
    const input = await body<AvailabilityInput>(c);
    const ctx = changeContext(c);
    return c.json({ entry: await run(c, async (s) => addAvailability(s, ctx, (await me(c, s)).id, input)) }, 201);
  });
  app.delete("/my/availability/:id", async (c) => {
    const ctx = changeContext(c);
    await run(c, async (s) => removeAvailability(s, ctx, c.req.param("id"), { staffId: (await me(c, s)).id }));
    return c.json({});
  });

  app.post("/my/time-off", async (c) => {
    const input = await body<{ from?: unknown; to?: unknown; note?: unknown }>(c);
    const ctx = changeContext(c);
    const planners = await plannersOf(k.db, c.get("member").companyId);
    const request = await run(c, async (s) => {
      const made = await askTimeOff(s, ctx, (await me(c, s)).id, input);
      await queuePlannerPushes(s, planners, { what: "timeoff", id: made.id });
      return made;
    });
    return c.json({ request }, 201);
  });
  app.delete("/my/time-off/:id", async (c) => {
    const ctx = changeContext(c);
    await run(c, async (s) => withdrawTimeOff(s, ctx, c.req.param("id"), { staffId: (await me(c, s)).id }));
    return c.json({});
  });
}
