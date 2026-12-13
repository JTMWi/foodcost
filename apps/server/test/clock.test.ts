import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { clockAction, mondayOf, momentOf, addDays } from "@foodcost/roster";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { install, type Install } from "./shift-install.ts";

/*
 * Clock-in, absences, timesheets and attendance over the routes (ADR 0024). The rules and the numbers are tested
 * in packages/shifts; here: who may, and that each route does what its name says.
 */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const today = new Date().toISOString().slice(0, 10);
const lastWeek = mondayOf(addDays(today, -7));

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  expect((await call("/apps", owner, "PUT", { tasks: true })).status).toBe(200);
  const sites = await json<{ id: string; timeZone: string }[]>(await call("/sites", owner));
  ids.site = sites[0]!.id;
  const person = async (name: string, login?: string) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(login ? { userId: login } : {}) }))).id;
  ids.ann = await person("Ann", userIds.cook!);
  ids.mia = await person("Mia", userIds.manager!);
  ids.bob = await person("Bob");
}, 60_000);
afterAll(async () => alone.db.close());

describe("the clock routes", () => {
  it("belong to shift planning, and clocking in stays out of the API", () => {
    for (const p of [
      "/my/clock",
      "/my/timesheet",
      "/my/attendance",
      "/clock/board",
      "/absences",
      "/timesheets",
      "/attendance",
      "/hours-export",
    ])
      expect(appOfPath(p), p).toBe("shifts");
    expect(APP_ONLY.test("/my/clock")).toBe(true);
    expect(APP_ONLY.test("/timesheets")).toBe(false);
  });

  it("let a person clock in, take a break and clock out, and record a resend once", async () => {
    const { call, cook, manager } = alone;
    expect(await json(await call("/my/clock", cook))).toMatchObject({
      me: { name: "Ann" },
      status: { status: "out" },
      canClock: true,
      openTasks: 0,
    });
    const inn = await call("/my/clock", cook, "POST", { action: "in", eventId: "route-in-0001" });
    expect(inn.status).toBe(200);
    expect((await json(inn)).status).toMatchObject({ status: "in", siteId: ids.site, shiftId: null });
    expect((await json(await call("/my/clock", cook, "POST", { action: "in", eventId: "route-in-0001" }))).status.status).toBe("in");
    const again = await call("/my/clock", cook, "POST", { action: "in", eventId: "route-in-0002" });
    expect(again.status).toBe(400);
    expect(await json(again)).toMatchObject({ error: expect.stringContaining("already clocked in"), field: "action" });
    expect((await json(await call("/my/clock", cook, "POST", { action: "break_start" }))).status.status).toBe("break");
    expect((await json(await call("/my/clock", cook, "POST", { action: "break_end" }))).status.status).toBe("in");
    // The day's board shows Ann in, without a shift, to a manager only.
    const board = await json(await call("/clock/board", manager));
    expect(board.rows).toMatchObject([{ name: "Ann", status: "in", noShift: true }]);
    expect((await call("/clock/board", cook)).status).toBe(403);
  });

  it("asks about open tasks at clock-out and writes the answer", async () => {
    const { call, cook, manager, db, companyId } = alone;
    const task = (await json(await call("/tasks/library", manager, "POST", { title: "Wipe the bar" }))).task.id;
    const given = await call("/tasks/assignments", manager, "POST", { taskId: task, siteId: ids.site, day: today, staffId: ids.ann });
    expect(given.status).toBe(201);
    expect((await json(await call("/my/clock", cook))).openTasks).toBe(1);
    const asked = await call("/my/clock", cook, "POST", { action: "out" });
    expect(asked.status).toBe(400);
    expect(await json(asked)).toMatchObject({ field: "tasksDone", error: expect.stringContaining("1 task still open today") });
    expect((await json(await call("/my/clock", cook, "POST", { action: "out", tasksDone: true }))).status.status).toBe("out");
    const row = await withCompany(db, companyId, (s) =>
      s.selectFrom("task_assignments").select("clock_out_confirmed_at").executeTakeFirstOrThrow(),
    );
    expect(row.clock_out_confirmed_at).not.toBeNull();
  });

  it("tell a login that is nobody in the staff list so, and keep viewers off the clock", async () => {
    const { call, owner, viewer } = alone;
    expect(await json(await call("/my/clock", owner))).toEqual({ me: null });
    const r = await call("/my/clock", owner, "POST", { action: "in" });
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field: "me" });
    expect((await call("/my/clock", viewer, "POST", { action: "in" })).status).toBe(403);
    expect(await json(await call("/my/timesheet", owner))).toEqual({ sheet: null });
    expect(await json(await call(`/my/attendance?from=${today}&to=${today}`, owner))).toEqual({ people: [] });
  });

  it("keep corrections and the settings to those who may", async () => {
    const { call, cook, manager, chef } = alone;
    const body = { staffId: ids.ann, day: today, as: "clock.in", time: "00:01", reason: "Forgot" };
    for (const who of [cook, chef]) expect((await call("/clock/corrections", who, "POST", body)).status).toBe(403);
    // The day already has Ann's times: writing a second clock-in in is out of order.
    const refused = await call("/clock/corrections", manager, "POST", body);
    expect(refused.status).toBe(400);
    expect(await json(refused)).toMatchObject({ error: expect.stringContaining("out of order") });
    expect(await json(await call("/clock/settings", manager))).toEqual({ lateMinutes: 5 });
    expect((await call("/clock/settings", manager, "PUT", { lateMinutes: 10 })).status).toBe(403);
    expect(await json(await call("/clock/settings", alone.owner, "PUT", { lateMinutes: 10 }))).toEqual({ lateMinutes: 10 });
    expect((await call("/clock/settings", alone.owner, "PUT", { lateMinutes: 500 })).status).toBe(400);
  });

  it("mark and unmark an absence for planners, and list who could take the shift", async () => {
    const { call, manager, cook, owner } = alone;
    const shift = (
      await json(
        await call("/shifts", manager, "POST", {
          siteId: ids.site,
          staffId: ids.bob,
          day: addDays(today, -1),
          start: "09:00",
          end: "13:00",
        }),
      )
    ).shift.id;
    expect((await call("/absences", cook, "POST", { shiftId: shift, kind: "sick" })).status).toBe(403);
    const marked = await call("/absences", manager, "POST", { shiftId: shift, kind: "sick" });
    expect(marked.status).toBe(201);
    const id = (await json(marked)).absence.id;
    expect(await json(await call(`/absences?from=${addDays(today, -3)}&to=${today}`, owner))).toMatchObject({
      absences: [{ id, kind: "sick", note: null }],
    });
    expect((await json(await call(`/absences/candidates/${shift}`, manager))).candidates.map((c: { name: string }) => c.name)).toEqual([
      "Ann",
      "Mia",
    ]);
    expect((await call(`/absences/candidates/${shift}`, cook)).status).toBe(403);
    expect((await call(`/absences/${id}`, manager, "DELETE")).status).toBe(200);
    expect((await call(`/absences/${id}`, manager, "DELETE")).status).toBe(400);
  });

  it("approve a finished week, refuse an own approval, reopen for owners only, and export approved hours", async () => {
    const { call, manager, owner, cook, db, companyId } = alone;
    const zone = (await json<{ timeZone: string }[]>(await call("/sites", owner)))[0]!.timeZone;
    const at = (day: string, hhmm: string) => momentOf(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), zone);
    const monday = lastWeek;
    await withCompany(db, companyId, async (s) => {
      for (const [who, from, to] of [
        [ids.ann, "09:00", "13:30"],
        [ids.mia, "10:00", "12:00"],
      ] as const) {
        await clockAction(s, { staffId: who!, source: "phone", userId: null, action: "in", siteId: ids.site }, at(monday, from));
        await clockAction(s, { staffId: who!, source: "phone", userId: null, action: "out" }, at(monday, to));
      }
    });
    const list = await json(await call(`/timesheets?week=${monday}`, manager));
    expect(list.sheets.map((t: { name: string; workedMin: number; status: string }) => [t.name, t.workedMin, t.status])).toEqual([
      ["Ann", 270, "open"],
      ["Mia", 120, "open"],
    ]);
    expect((await call(`/timesheets?week=${monday}`, cook)).status).toBe(403);
    // Mia is the manager's own person: she can't approve her own hours, an owner can approve them.
    const own = await call(`/timesheets/${ids.mia}/approve`, manager, "POST", { week: monday });
    expect(own.status).toBe(400);
    expect(await json(own)).toMatchObject({ error: expect.stringContaining("approve your own") });
    expect((await call(`/timesheets/${ids.ann}/approve`, cook, "POST", { week: monday })).status).toBe(403);
    expect((await call(`/timesheets/${ids.ann}/approve`, manager, "POST", { week: monday })).status).toBe(200);
    expect((await json(await call(`/timesheets/${ids.mia}/approve`, owner, "POST", { week: monday }))).sheet).toMatchObject({
      status: "approved",
      workedMin: 120,
    });
    // Ann sees her own approved week, and may no longer add a remark.
    expect((await json(await call(`/my/timesheet?week=${monday}`, cook))).sheet).toMatchObject({ status: "approved", workedMin: 270 });
    expect((await call("/my/timesheet/remark", cook, "PUT", { week: monday, remark: "late" })).status).toBe(400);
    const csv = await call(`/hours-export?from=${monday}&to=${addDays(monday, 6)}&sep=semicolon`, manager);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const text = await csv.text();
    expect(text).toContain(`Ann;;`);
    expect(text).toContain(";4,50\r\n");
    expect(text).toContain(";2,00\r\n");
    expect((await call(`/hours-export?from=${monday}&to=${monday}`, cook)).status).toBe(403);
    expect((await call(`/timesheets/${ids.ann}/reopen`, manager, "POST", { week: monday })).status).toBe(403);
    expect((await json(await call(`/timesheets/${ids.ann}/reopen`, owner, "POST", { week: monday }))).sheet.status).toBe("open");
    // Attendance: a manager reads anyone's, a person reads their own.
    expect((await json(await call(`/attendance?from=${monday}&to=${addDays(monday, 6)}`, manager))).people).toEqual([]);
    expect((await call(`/attendance?from=${monday}&to=${monday}`, cook)).status).toBe(403);
    expect((await json(await call(`/my/attendance?from=${monday}&to=${addDays(monday, 6)}`, cook))).people).toEqual([]);
  });
});
