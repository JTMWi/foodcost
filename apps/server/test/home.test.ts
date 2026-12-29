import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { addDays, clockAction, mondayOf, momentOf } from "@foodcost/roster";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { install, type Install } from "./shift-install.ts";

/*
 * Home (plan "Home tab dashboard", phase 1): a person's own next shift, clock and hours. The numbers are worked out
 * by hand from the clock times written below.
 */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const today = new Date().toISOString().slice(0, 10);
const lastMonday = mondayOf(addDays(today, -7));
const thisMonday = mondayOf(today);
/** This week's clocked spans (start, end): on a Monday they may still be running while the tests do. */
const spans: [number, number][] = [];
const same = (a: string, b: string, n: number) => a.slice(0, n) === b.slice(0, n);

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds, db, companyId } = alone;
  const sites = await json<{ id: string; timeZone: string }[]>(await call("/sites", owner));
  ids.site = sites[0]!.id;
  const person = async (name: string, login?: string) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(login ? { userId: login } : {}) }))).id;
  ids.ann = await person("Ann", userIds.cook!);
  ids.bob = await person("Bob");
  const at = (day: string, hhmm: string) => momentOf(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), sites[0]!.timeZone);
  await withCompany(db, companyId, async (s) => {
    const work = async (who: string, day: string, from: string, to: string) => {
      await clockAction(s, { staffId: who, source: "phone", userId: null, action: "in", siteId: ids.site }, at(day, from));
      await clockAction(s, { staffId: who, source: "phone", userId: null, action: "out" }, at(day, to));
      if (day === thisMonday) spans.push([at(day, from), at(day, to)]);
    };
    await work(ids.ann!, lastMonday, "09:00", "13:30"); // 270 min, in a week that gets approved
    await work(ids.ann!, thisMonday, "08:00", "10:00"); // 120 min, this week, not approved
    await work(ids.bob!, thisMonday, "08:00", "20:00"); // someone else's hours never show up for Ann
  });
  expect((await call(`/timesheets/${ids.ann}/approve`, alone.manager, "POST", { week: lastMonday })).status).toBe(200);
}, 60_000);
afterAll(async () => alone.db.close());

describe("GET /my/home", () => {
  it("belongs to shift planning and stays out of the API", () => {
    expect(appOfPath("/my/home")).toBe("shifts");
    expect(APP_ONLY.test("/my/home")).toBe(true);
  });

  it("adds up a person's own clocked hours for the week, month and year, and says how much waits for approval", async () => {
    const home = await json(await call("/my/home"));
    const inMonth = (d: string) => same(d, today, 7);
    const inYear = (d: string) => same(d, today, 4);
    // 120 minutes this week (Ann's only); last week's 270 is approved.
    expect(home.me).toMatchObject({ name: "Ann" });
    expect(home.week).toMatchObject({ from: thisMonday, workedMin: 120, unapprovedMin: 120 });
    expect(home.month.workedMin).toBe((inMonth(lastMonday) ? 270 : 0) + (inMonth(thisMonday) ? 120 : 0));
    expect(home.month.unapprovedMin).toBe(inMonth(thisMonday) ? 120 : 0);
    expect(home.year.workedMin).toBe((inYear(lastMonday) ? 270 : 0) + (inYear(thisMonday) ? 120 : 0));
    expect(home.year.unapprovedMin).toBe(inYear(thisMonday) ? 120 : 0);
    expect(home).toMatchObject({ canClock: true, tasks: null, clock: { status: "out" } });
  });

  it("shows the next shift Ann was told, and never a draft", async () => {
    const { manager } = alone;
    const day = addDays(today, 3);
    const made = await call("/shifts", manager, "POST", { siteId: ids.site, staffId: ids.ann, day, start: "17:00", end: "23:00" });
    expect(made.status).toBe(201);
    expect((await json(await call("/my/home"))).next).toBeNull();
    expect((await call("/roster/publish", manager, "POST", { siteId: ids.site, from: day, to: day })).status).toBe(200);
    const home = await json(await call("/my/home"));
    expect(home.next).toMatchObject({ day, startMin: 1020, endMin: 1380, siteId: ids.site });
    expect(home.week.plannedMin).toBe(day <= addDays(thisMonday, 6) ? 360 : 0);
  });

  it("counts a student's hours as clocked plus elsewhere, with the planned shifts to come shown apart", async () => {
    const { owner } = alone;
    const year = Number(today.slice(0, 4));
    expect((await call("/my/home")).status).toBe(200);
    expect((await json(await call("/my/home"))).student).toBeNull();
    const made = await call(`/people/${ids.ann}/contracts`, owner, "POST", { kind: "student", startsOn: `${year}-01-01` });
    expect(made.status, JSON.stringify(await made.clone().json())).toBe(201);
    expect((await call(`/people/${ids.ann}/student-year`, owner, "PUT", { year, hoursElsewhere: 100 })).status).toBe(200);
    const inYear = (d: string) => d.slice(0, 4) === String(year);
    // Started hours: 270 min is 5 h and 120 min is 2 h, as the roster counts a shift; the shift on the 3rd day from now is 6 h.
    const clocked = (inYear(lastMonday) ? 5 : 0) + (inYear(thisMonday) ? 2 : 0);
    const planned = inYear(addDays(today, 3)) ? 6 : 0;
    const home = await json(await call("/my/home"));
    expect(home.student).toEqual({
      year,
      limit: 650,
      clockedHours: clocked,
      elsewhereHours: 100,
      plannedHours: planned,
      warn: false,
      over: false,
    });
    expect(home.extra).toBeNull();
    // 600 hours elsewhere puts used and planned together at 600 + clocked + planned: past the warning point (80 % of 650 = 520).
    await call(`/people/${ids.ann}/student-year`, owner, "PUT", { year, hoursElsewhere: 600 });
    expect((await json(await call("/my/home"))).student).toMatchObject({ elsewhereHours: 600, warn: true, over: false });
    // One hour past the limit, whatever the clocked and planned hours are on the day the test runs (at the year's end the
    // planned shift falls in the next year).
    const past = 651 - clocked - planned;
    await call(`/people/${ids.ann}/student-year`, owner, "PUT", { year, hoursElsewhere: past });
    expect((await json(await call("/my/home"))).student).toMatchObject({ over: true, warn: false });
    // A planner may accept going past the limit: then the screen does not warn.
    await call(`/people/${ids.ann}/student-year`, owner, "PUT", { year, hoursElsewhere: past, ordinary: true });
    expect((await json(await call("/my/home"))).student).toMatchObject({ over: false, warn: false });
  });

  it("counts an extra's days this year, worked or planned, against the days allowed", async () => {
    const { owner, manager, db, companyId, userIds } = alone;
    const year = Number(today.slice(0, 4));
    const mia = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Mia", userId: userIds.manager }))).id;
    expect((await call(`/people/${mia}/contracts`, owner, "POST", { kind: "extra", startsOn: `${year}-01-01` })).status).toBe(201);
    const sites = await json<{ timeZone: string }[]>(await call("/sites", owner));
    const at = (day: string) => momentOf(day, 9 * 60, sites[0]!.timeZone);
    const days = [lastMonday, addDays(lastMonday, 1)];
    await withCompany(db, companyId, async (s) => {
      for (const d of days) {
        await clockAction(s, { staffId: mia, source: "phone", userId: null, action: "in", siteId: ids.site }, at(d));
        await clockAction(s, { staffId: mia, source: "phone", userId: null, action: "out" }, at(d) + 4 * 3_600_000);
      }
    });
    const home = await json(await call("/my/home", manager));
    expect(home.student).toBeNull();
    expect(home.extra).toEqual({ year, days: days.filter((d) => d.slice(0, 4) === String(year)).length, limit: 50 });
  });

  it("is empty for a login with no staff record, and takes no person from the request", async () => {
    const { viewer } = alone;
    expect(await json(await call("/my/home", viewer))).toEqual({ me: null });
    expect((await json(await call(`/my/home?staffId=${ids.bob}&staff_id=${ids.bob}`))).week.workedMin).toBe(120);
  });
});

describe("GET /my/home/planner", () => {
  it("is for planners only: counts, no names, each part by what the person may do", async () => {
    const { manager, cook, chef, viewer } = alone;
    const from = addDays(today, 10);
    expect((await call("/my/time-off", cook, "POST", { from, to: from })).status).toBe(201);
    // Whoever's hours of this week are running right now is in (only on a Monday, before they end); the rest of the week nobody is.
    const before = spans.filter(([a, b]) => a <= Date.now() && Date.now() < b).length;
    const home = await json(await call("/my/home/planner", manager));
    const after = spans.filter(([a, b]) => a <= Date.now() && Date.now() < b).length;
    expect(home.planner.asks).toEqual({ timeOff: 1, swaps: 0, shiftRequests: 0 });
    expect([before, after]).toContain(home.planner.board.in);
    // Only numbers: no person's name or id is in the answer.
    expect(JSON.stringify(home)).not.toMatch(/Ann|Bob|Mia/);
    expect((await json(await call("/my/home/planner", cook))).planner).toBeNull();
    expect((await json(await call("/my/home/planner", viewer))).planner).toBeNull();
    // A chef has roster write but plans nobody until an owner says whom, so the request is not counted for them.
    expect((await json(await call("/my/home/planner", chef))).planner?.asks ?? { timeOff: 0 }).toMatchObject({ timeOff: 0 });
  });

  it("belongs to shift planning and stays out of the API", () => {
    expect(appOfPath("/my/home/planner")).toBe("shifts");
    expect(APP_ONLY.test("/my/home/planner")).toBe(true);
  });
});

function call(path: string, who = alone.cook, method = "GET", body?: unknown) {
  return alone.call(path, who, method, body);
}
