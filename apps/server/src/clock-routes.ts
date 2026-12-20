import type { Context, Hono } from "hono";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { InputError, type CompanyScope } from "@foodcost/db";
import { readRules } from "@foodcost/roster";
import {
  approveWeek,
  attendanceFigures,
  candidatesFor,
  clockAction,
  clearPin,
  clockStatus,
  giveOneTimePin,
  correctClock,
  dayBoard,
  hoursCsv,
  lateMinutes,
  listAbsences,
  markAbsence,
  myHome,
  pinStatus,
  plannerHome,
  rangeOf,
  reopenWeek,
  setLateMinutes,
  setPin,
  setRemark,
  myTeamIds,
  timesheetTeamOf,
  staffOfUser,
  timesheetOf,
  timesheetsOfWeek,
  unmarkAbsence,
  type ClockAction,
  type CorrectionInput,
} from "@foodcost/roster";
import { confirmClockOut, openTasksOf, type Viewer } from "@foodcost/tasks";
import type { BlockList } from "node:net";
import { placeRoutes } from "./place-routes.ts";
import { planGuard } from "./plan-guard.ts";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Clock-in, absences, timesheets and attendance (ADR 0024). A person clocks themselves in and out on `/my/clock`
 * (`clock use`; the person is the staff record their login is linked to, never an id from the request). Managers
 * (`clock correct`) see the day's board, fix a time with a reason, approve weeks and read attendance and the hours
 * export; an owner or admin (`roster override`) reopens a week. Marking an absence is `roster write`.
 */
export function clockRoutes(app: Hono<Env>, k: Kit, startApp: StartApp, trustedProxies: BlockList | null = null) {
  const { allowed, refuse, changeContext, run, body, log, company } = k;
  const guard = planGuard(k);
  const place = placeRoutes(app, k, trustedProxies);
  const today = () => new Date().toISOString().slice(0, 10);
  const text = (v: unknown) => (v == null ? "" : String(v));

  const me = async (c: Context<Env>, s: CompanyScope) => {
    const person = await staffOfUser(s, c.get("member").userId);
    if (!person) throw new InputError("Your login isn't linked to a person in the staff list yet. Ask your manager to link it.", "me");
    return person;
  };
  const viewerOf = async (c: Context<Env>, s: CompanyScope, staffId: string): Promise<Viewer> => ({
    level: c.get("member").access.taskLevel,
    staffId,
    plans: false,
  });

  /* ---- a person's own clock, timesheet and figures ---- */
  app.get("/my/clock", async (c) => {
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { me: null };
        const status = await clockStatus(s, person.id);
        const sites = (await s.selectFrom("sites").select(["id", "name", "clock_rules"]).where("archived_at", "is", null).execute())
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(({ clock_rules, ...site }) => ({ ...site, place: place.summaryOf(readRules(clock_rules)) }));
        const tasksOn = (await getCompanyApps(s, startApp)).tasks;
        const open = tasksOn && status.day ? await openTasksOf(s, person.id, status.day, await viewerOf(c, s, person.id)) : [];
        return { me: person, status, sites, openTasks: open.length, canClock: allowed(c, "clock", "use") };
      }),
    );
  });
  /** Home: the person's own next shift, clock and hours, and the tasks still open today. No id comes from the request. */
  app.get("/my/home", async (c) => {
    const server = today();
    const said = c.req.query("today") ?? "";
    const day = /^\d{4}-\d{2}-\d{2}$/.test(said) && Math.abs(Date.parse(said) - Date.parse(server)) <= 86_400_000 ? said : server;
    const { country } = await company(c);
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { me: null };
        const home = await myHome(s, person.id, { today: day, country });
        const tasksOn = (await getCompanyApps(s, startApp)).tasks;
        const open = tasksOn ? await openTasksOf(s, person.id, day, await viewerOf(c, s, person.id)) : [];
        return { me: person, ...home, canClock: allowed(c, "clock", "use"), tasks: tasksOn ? { open: open.length } : null };
      }),
    );
  });
  /** Home for planners (phase 3): counts only, each part by what the person may do, inside the people they plan for. */
  app.get("/my/home/planner", async (c) => {
    const server = today();
    const said = c.req.query("today") ?? "";
    const day = /^\d{4}-\d{2}-\d{2}$/.test(said) && Math.abs(Date.parse(said) - Date.parse(server)) <= 86_400_000 ? said : server;
    const { country } = await company(c);
    const may = {
      board: allowed(c, "clock", "correct"),
      asks: allowed(c, "roster", "write"),
      reminders: allowed(c, "roster", "compliance"),
    };
    if (!may.board && !may.asks && !may.reminders) return c.json({ planner: null });
    return c.json({
      planner: await run(c, (s) =>
        plannerHome(s, { reach: c.get("member").access.plan, userId: c.get("member").userId, ...may, country, today: day }),
      ),
    });
  });
  app.post("/my/clock", async (c) => {
    if (!allowed(c, "clock", "use")) return refuse(c);
    const input = await body<{ action?: unknown; eventId?: unknown; siteId?: unknown; tasksDone?: unknown; place?: unknown }>(c);
    const userId = c.get("member").userId;
    // Screens' code keys are read before the company transaction (SQLite has one connection).
    const keys = input.action === "in" ? await place.keysOf(c.get("member").companyId) : new Map<string, string[]>();
    return c.json(
      await run(c, async (s) => {
        const person = await me(c, s);
        const before = await clockStatus(s, person.id);
        const question = input.action === "out" && before.status === "in" && before.day && (await getCompanyApps(s, startApp)).tasks;
        const open = question ? await openTasksOf(s, person.id, before.day!, await viewerOf(c, s, person.id)) : [];
        if (open.length && typeof input.tasksDone !== "boolean")
          throw new InputError(
            open.length === 1
              ? "You have 1 task still open today. Say whether they were done, then clock out."
              : `You have ${open.length} tasks still open today. Say whether they were done, then clock out.`,
            "tasksDone",
            open.length === 1
              ? { key: "You have 1 task still open today. Say whether they were done, then clock out." }
              : {
                  key: "You have {{count}} tasks still open today. Say whether they were done, then clock out.",
                  values: { count: open.length },
                },
          );
        const status = await clockAction(s, {
          staffId: person.id,
          action: input.action as ClockAction,
          source: "phone",
          eventId: input.eventId == null ? null : text(input.eventId),
          siteId: input.siteId == null || input.siteId === "" ? null : text(input.siteId),
          userId,
          placeCheck: place.checker(c, input.place, keys),
        });
        if (open.length && input.tasksDone === true) await confirmClockOut(s, person.id, before.day!, await viewerOf(c, s, person.id));
        return { status };
      }),
    );
  });
  app.get("/my/timesheet", async (c) => {
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        return person ? { sheet: await timesheetOf(s, person.id, c.req.query("week")) } : { sheet: null };
      }),
    );
  });
  app.put("/my/timesheet/remark", async (c) => {
    const input = await body<{ week?: unknown; remark?: unknown }>(c);
    await run(c, async (s) => setRemark(s, (await me(c, s)).id, input.week, input.remark));
    return c.json({});
  });
  app.get("/my/attendance", async (c) => {
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { people: [] };
        return attendanceFigures(s, { from, to, staffId: person.id });
      }),
    );
  });

  /* ---- clock-in PIN (ADR 0029, phase 3) ---- */
  /** A person's own PIN for the shared kiosk. It is never shown or sent back; only whether there is one. */
  app.get("/my/pin", async (c) => {
    return c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        return person ? { me: person, pin: await pinStatus(s, person.id) } : { me: null, pin: null };
      }),
    );
  });
  app.put("/my/pin", async (c) => {
    if (!allowed(c, "clock", "use")) return refuse(c);
    const input = await body<{ pin?: unknown }>(c);
    const done = await run(c, async (s) => {
      const person = await me(c, s);
      await setPin(s, person.id, input.pin);
      return pinStatus(s, person.id);
    });
    await log(c, "pin.set", {});
    return c.json({ pin: done });
  });
  /** Who has a PIN, for the people list. Never a PIN. */
  app.get("/clock/pins", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const rows = await run(c, (s) => s.selectFrom("staff_pins").select(["staff_id", "digits", "must_change", "set_at"]).execute());
    return c.json({
      pins: rows.map((r) => ({ staffId: r.staff_id, digits: r.digits, mustChange: r.must_change === 1, setAt: Number(r.set_at) })),
    });
  });
  /** A manager clears a PIN: the person chooses a new one (or gets a one-time one). Managers never see a PIN. */
  app.delete("/clock/pins/:staffId", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const staffId = c.req.param("staffId");
    const had = await run(c, (s) => clearPin(s, staffId));
    await log(c, "pin.cleared", { staffId });
    return c.json({ cleared: had });
  });
  /** For someone with no login: six digits, shown once, that they must change at the kiosk. */
  app.post("/clock/pins/:staffId/one-time", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const staffId = c.req.param("staffId");
    const pin = await run(c, (s) => giveOneTimePin(s, staffId));
    await log(c, "pin.one_time", { staffId });
    return c.json({ pin }, 201);
  });

  /* ---- managers ---- */
  app.get("/clock/board", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return c.json(await run(c, (s) => dayBoard(s, { day: c.req.query("day") || today(), siteId })));
  });
  app.post("/clock/corrections", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const input = await body<CorrectionInput>(c);
    const userId = c.get("member").userId;
    const done = await run(c, (s) => correctClock(s, input, { userId }));
    await log(c, "clock.corrected", { staffId: text(input.staffId), day: text(input.day) });
    return c.json(done, 201);
  });
  app.get("/clock/settings", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json({ lateMinutes: await run(c, (s) => lateMinutes(s)) });
  });
  app.put("/clock/settings", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ lateMinutes?: unknown }>(c);
    return c.json({ lateMinutes: await run(c, (s) => setLateMinutes(s, input.lateMinutes)) });
  });

  /* ---- absences ---- */
  app.get("/absences", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    return c.json({ absences: await run(c, (s) => listAbsences(s, { from, to, staffId: c.req.query("staffId") || null })) });
  });
  app.post("/absences", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<{ shiftId?: unknown; kind?: unknown; note?: unknown }>(c);
    const out = await guard.shifts(c, typeof input.shiftId === "string" ? [input.shiftId] : []);
    if (out) return out;
    const ctx = changeContext(c);
    return c.json({ absence: await run(c, (s) => markAbsence(s, ctx, input, { today: today() })), batchId: ctx.batchId }, 201);
  });
  app.delete("/absences/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.absence(c, c.req.param("id"));
    if (out) return out;
    const ctx = changeContext(c);
    await run(c, (s) => unmarkAbsence(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.get("/absences/candidates/:shiftId", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.shifts(c, [c.req.param("shiftId")]);
    if (out) return out;
    return c.json({ candidates: await run(c, (s) => candidatesFor(s, c.req.param("shiftId"))) });
  });

  /* ---- timesheets, figures, export ---- */
  app.get("/timesheets", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    return c.json({ sheets: await run(c, (s) => timesheetsOfWeek(s, c.req.query("week"), { today: today() })) });
  });
  app.get("/timesheets/:staffId", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    return c.json({ sheet: await run(c, (s) => timesheetOf(s, c.req.param("staffId"), c.req.query("week"), { today: today() })) });
  });
  app.post("/timesheets/:staffId/approve", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const input = await body<{ week?: unknown }>(c);
    const userId = c.get("member").userId;
    const mayApproveOwn = allowed(c, "roster", "override");
    const staffId = c.req.param("staffId");
    // Someone with people under them approves only those their links give the timesheets authority over; a planner for everyone, or a person with no team, is not narrowed.
    if (!mayApproveOwn) {
      const team = await run(c, (s) => timesheetTeamOf(s, userId));
      if (team && !team.includes(staffId)) return c.json({ error: "You can only approve the hours of the people in your team." }, 403);
    }
    const sheet = await run(c, async (s) => {
      const mine = await staffOfUser(s, userId);
      return approveWeek(
        s,
        { staffId: c.req.param("staffId"), week: input.week, userId, own: mine?.id === c.req.param("staffId"), mayApproveOwn },
        { today: today() },
      );
    });
    await log(c, "timesheet.approved", { staffId: sheet.staffId, week: sheet.weekStart });
    return c.json({ sheet });
  });
  app.post("/timesheets/:staffId/reopen", async (c) => {
    if (!allowed(c, "roster", "override")) return refuse(c);
    const input = await body<{ week?: unknown }>(c);
    const sheet = await run(c, (s) => reopenWeek(s, c.req.param("staffId"), input.week, { today: today() }));
    await log(c, "timesheet.reopened", { staffId: sheet.staffId, week: sheet.weekStart });
    return c.json({ sheet });
  });
  app.get("/attendance", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const userId = c.get("member").userId;
    const team = c.req.query("team") === "1";
    return c.json(
      await run(c, async (s) =>
        attendanceFigures(s, {
          from,
          to,
          staffId: c.req.query("staffId") || null,
          staffIds: team ? await myTeamIds(s, userId) : null,
          today: today(),
        }),
      ),
    );
  });
  app.get("/hours-export", async (c) => {
    if (!allowed(c, "clock", "correct")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const userId = c.get("member").userId;
    const team = c.req.query("team") === "1";
    const csv = await run(c, async (s) =>
      hoursCsv(s, { from, to, staffIds: team ? await myTeamIds(s, userId) : null, semicolon: c.req.query("sep") === "semicolon" }),
    );
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="hours-${from}-${to}.csv"`);
    return c.body(csv);
  });
}
