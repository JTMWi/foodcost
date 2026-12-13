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

  it("is empty for a login with no staff record, and takes no person from the request", async () => {
    const { viewer } = alone;
    expect(await json(await call("/my/home", viewer))).toEqual({ me: null });
    expect((await json(await call(`/my/home?staffId=${ids.bob}&staff_id=${ids.bob}`))).week.workedMin).toBe(120);
  });
});

function call(path: string, who = alone.cook, method = "GET", body?: unknown) {
  return alone.call(path, who, method, body);
}
