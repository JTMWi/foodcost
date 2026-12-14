import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { appOfPath } from "../src/app-routes.ts";
import { install, type Install } from "./shift-install.ts";

/*
 * The roster routes (ADR 0019): who may read, plan and publish, and that each route does what its name says.
 * The rules themselves are tested in packages/shifts. 4 January 2027 is a Monday.
 */
let alone: Install;
let both: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, unknown>>(r: Response) => (await r.json()) as T;
interface Shift {
  id: string;
  day: string;
  start: string;
  end: string;
  staffId: string | null;
  state: string;
}
const week = "from=2027-01-04&to=2027-01-10";

beforeAll(async () => {
  alone = await install("shifts");
  both = await install();
  const { call, owner } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.cook = (await json<{ id: string }>(await call("/positions", owner, "POST", { name: "Cook" }))).id;
  ids.ann = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Ann" }))).id;
  ids.bob = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Bob" }))).id;
  await call(`/people/${ids.ann}/contracts`, owner, "POST", { kind: "fixed", startsOn: "2026-01-01", weeklyHours: 20 });
}, 60_000);
afterAll(async () => {
  await alone.db.close();
  await both.db.close();
});

describe("the roster routes", () => {
  it("belong to shift planning and are closed where it is off", async () => {
    for (const p of ["/roster", "/roster/publish", "/roster/hours", "/shifts", "/shifts/1/restore"]) expect(appOfPath(p), p).toBe("shifts");
    const r = await both.call(`/roster?${week}`, both.owner);
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ appOff: "shifts" });
    expect((await both.call("/shifts", both.owner, "POST", { day: "2027-01-04" })).status).toBe(403);
  });

  it("give ordinary staff nothing of the planners' roster", async () => {
    const { call, cook } = alone;
    for (const path of [`/roster?${week}`, "/roster/hours?day=2027-01-04", `/roster/pending?${week}`, "/shifts/x"])
      expect((await call(path, cook)).status, path).toBe(403);
    expect((await call("/shifts", cook, "POST", { siteId: ids.site, day: "2027-01-04", start: "09:00", end: "12:00" })).status).toBe(403);
    expect((await call("/shifts/x", cook, "PUT", { note: "x" })).status).toBe(403);
    expect((await call("/shifts/x", cook, "DELETE")).status).toBe(403);
    expect((await call("/shifts/x/restore", cook, "POST")).status).toBe(403);
    expect((await call("/roster/publish", cook, "POST", { siteId: ids.site })).status).toBe(403);
    expect((await call("/roster/copy-week", cook, "POST", { siteId: ids.site })).status).toBe(403);
  });

  it("let a manager plan a week, see the hours and publish it", async () => {
    const { call, manager, db, companyId, userIds } = alone;
    const made = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      positionId: ids.cook,
      staffId: ids.ann,
      day: "2027-01-04",
      start: "18:00",
      end: "23:00",
      breakMinutes: 30,
    });
    expect(made.status).toBe(201);
    const first = await json<{ shift: Shift; made: number; batchId: string }>(made);
    expect(first).toMatchObject({ made: 1, shift: { day: "2027-01-04", start: "18:00", end: "23:00", staffId: ids.ann, state: "never" } });
    ids.shift = first.shift.id;
    const repeated = await json<{ made: number }>(
      await call("/shifts", manager, "POST", {
        siteId: ids.site,
        staffId: ids.bob,
        day: "2027-01-05",
        start: "09:00",
        end: "13:00",
        repeat: { every: "day", count: 3 },
      }),
    );
    expect(repeated.made).toBe(3);

    const roster = await json<{ from: string; to: string; shifts: Shift[] }>(await call(`/roster?${week}&siteId=${ids.site}`, manager));
    expect(roster.shifts.map((s) => [s.day, s.start, s.staffId])).toEqual([
      ["2027-01-04", "18:00", ids.ann],
      ["2027-01-05", "09:00", ids.bob],
      ["2027-01-06", "09:00", ids.bob],
      ["2027-01-07", "09:00", ids.bob],
    ]);
    expect((await json<{ shifts: Shift[] }>(await call(`/roster?${week}&siteId=nowhere`, manager))).shifts).toEqual([]);

    // What was typed wrong is a 400 that names the field.
    const wrong = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffId: ids.ann,
      day: "2027-01-04",
      start: "22:00",
      end: "23:30",
    });
    expect(wrong.status).toBe(400);
    expect(await json(wrong)).toMatchObject({
      field: "staffId",
      error: expect.stringContaining("Ann already works on 2027-01-04 from 18:00 to 23:00."),
    });
    expect((await call("/roster?from=2027-01-10&to=2027-01-04", manager)).status).toBe(400);
    expect((await call("/roster", manager)).status).toBe(400);
    expect((await call("/roster/hours?day=monday", manager)).status).toBe(400);
    expect((await call(`/shifts/${ids.shift}`, manager, "PUT", { note: "x", scope: "some" })).status).toBe(400);
    expect((await call(`/shifts/${ids.shift}?scope=some`, manager, "DELETE")).status).toBe(400);
    expect((await call("/shifts/nope", manager, "PUT", { note: "x" })).status).toBe(400);

    expect(await json(await call(`/shifts/${ids.shift}`, manager))).toMatchObject({
      id: ids.shift,
      start: "18:00",
      minutes: 270,
      told: null,
    });
    expect((await call("/shifts/nope", manager)).status).toBe(400);
    const changed = await json<{ shift: Shift; changed: number }>(await call(`/shifts/${ids.shift}`, manager, "PUT", { start: "17:00" }));
    expect(changed).toMatchObject({ changed: 1, shift: { start: "17:00", end: "22:00" } });

    // Ann: 5 hours less 30 minutes against 20 hours; Bob: 3 x 4 hours and no contract.
    expect(await json(await call("/roster/hours?day=2027-01-06", manager))).toEqual({
      from: "2027-01-04",
      to: "2027-01-10",
      people: [
        { staffId: ids.ann, minutes: 270, shifts: 1, contractMinutes: 1200, overMinutes: -930 },
        { staffId: ids.bob, minutes: 720, shifts: 3, contractMinutes: null, overMinutes: null },
      ].sort((a, b) => a.staffId!.localeCompare(b.staffId!)),
    });

    const pending = await json<{ changes: { kind: string }[] }>(await call(`/roster/pending?${week}&siteId=${ids.site}`, manager));
    expect(pending.changes.map((c) => c.kind)).toEqual(["new", "new", "new", "new"]);
    const published = await call("/roster/publish", manager, "POST", { siteId: ids.site, from: "2027-01-04", to: "2027-01-10" });
    expect(published.status).toBe(200);
    expect(await json(published)).toMatchObject({ new: 4, changed: 0, removed: 0, staffIds: [ids.ann, ids.bob].sort() });
    const events = await withCompany(db, companyId, (s) => s.selectFrom("events").select(["type", "user_id", "site_id"]).execute());
    expect(events).toEqual([{ type: "roster.published", user_id: userIds.manager, site_id: ids.site }]);
    expect((await json<{ changes: unknown[] }>(await call(`/roster/pending?${week}&siteId=${ids.site}`, manager))).changes).toEqual([]);
    expect((await call("/roster/publish", manager, "POST", { from: "2027-01-04", to: "2027-01-10" })).status).toBe(400);
  });

  it("keep a published shift until staff are told it is gone, and put it back", async () => {
    const { call, manager } = alone;
    expect(await json(await call(`/shifts/${ids.shift}`, manager, "DELETE"))).toMatchObject({ removed: 1 });
    const roster = await json<{ shifts: Shift[] }>(await call(`/roster?from=2027-01-04&to=2027-01-04`, manager));
    expect(roster.shifts.map((s) => [s.id, s.state])).toEqual([[ids.shift, "removed"]]);
    const back = await call(`/shifts/${ids.shift}/restore`, manager, "POST");
    expect(back.status).toBe(200);
    expect(await json(back)).toMatchObject({ shift: { id: ids.shift, state: "same" } });
    // All three of Bob's mornings at once.
    const bobs = (await json<{ shifts: Shift[] }>(await call(`/roster?from=2027-01-05&to=2027-01-07`, manager))).shifts;
    expect(await json(await call(`/shifts/${bobs[1]!.id}?scope=following`, manager, "DELETE"))).toMatchObject({ removed: 2 });
    expect(
      (await json<{ shifts: Shift[] }>(await call(`/roster?from=2027-01-05&to=2027-01-07`, manager))).shifts.map((s) => s.state),
    ).toEqual(["same", "removed", "removed"]);
  });

  it("mark public holidays and the days that are short of people", async () => {
    const { call, manager, cook } = alone;
    // One cook every Friday at this site; nobody is planned on Friday the 1st of January 2027, a holiday.
    const set = await call("/roster/needs", manager, "PUT", { siteId: ids.site, needs: [{ positionId: ids.cook, weekday: 4, count: 1 }] });
    expect(set.status).toBe(200);
    expect(await json(await call(`/roster/needs?siteId=${ids.site}`, manager))).toEqual({
      needs: [{ positionId: ids.cook, weekday: 4, count: 1 }],
    });
    const roster = await json<{ holidays: unknown[]; short: unknown[] }>(
      await call(`/roster?from=2026-12-28&to=2027-01-03&siteId=${ids.site}`, manager),
    );
    expect(roster.holidays).toEqual([{ day: "2027-01-01", name: "New Year's Day" }]);
    expect(roster.short).toEqual([{ day: "2027-01-01", positionId: ids.cook, needed: 1, planned: 0 }]);
    // Without a site there are holidays but no needs to be short of.
    expect((await json<{ short: unknown[] }>(await call("/roster?from=2026-12-28&to=2027-01-03", manager))).short).toEqual([]);
    expect(
      (await call("/roster/needs", manager, "PUT", { siteId: ids.site, needs: [{ positionId: ids.cook, weekday: 9, count: 1 }] })).status,
    ).toBe(400);
    expect((await call("/roster/needs", cook, "PUT", { siteId: ids.site, needs: [] })).status).toBe(403);
    expect((await call(`/roster/needs?siteId=${ids.site}`, cook)).status).toBe(403);
  });

  it("keep a week as a template and lay it over another", async () => {
    const { call, manager, cook } = alone;
    const made = await call("/roster/templates", manager, "POST", { siteId: ids.site, name: "First week", from: "2027-01-04" });
    expect(made.status).toBe(201);
    // Ann's evening and Bob's one morning that is still on the roster.
    const template = await json<{ id: string; name: string; shifts: number }>(made);
    expect(template).toMatchObject({ name: "First week", shifts: 2 });
    expect((await json<{ templates: unknown[] }>(await call(`/roster/templates?siteId=${ids.site}`, manager))).templates).toHaveLength(1);
    expect((await call("/roster/templates", manager, "POST", { siteId: ids.site, name: "First week", from: "2027-01-04" })).status).toBe(
      400,
    );
    const used = await call(`/roster/templates/${template.id}/use`, manager, "POST", { to: "2027-02-01" });
    expect(used.status).toBe(201);
    expect(await json(used)).toMatchObject({ copied: 2, open: 0 });
    expect(
      (await json<{ shifts: Shift[] }>(await call("/roster?from=2027-02-01&to=2027-02-07", manager))).shifts.map((s) => [s.day, s.staffId]),
    ).toEqual([
      ["2027-02-01", ids.ann],
      ["2027-02-02", ids.bob],
    ]);
    for (const [path, method, body] of [
      ["/roster/templates", "POST", { siteId: ids.site, name: "X", from: "2027-01-04" }],
      [`/roster/templates/${template.id}/use`, "POST", { to: "2027-03-01" }],
      [`/roster/templates/${template.id}`, "DELETE", undefined],
      ["/roster/templates", "GET", undefined],
    ] as const)
      expect((await call(path, cook, method, body)).status, path).toBe(403);
    expect((await call(`/roster/templates/${template.id}`, manager, "DELETE")).status).toBe(200);
    expect((await json<{ templates: unknown[] }>(await call("/roster/templates", manager))).templates).toEqual([]);
  });

  it("copy a week and undo it from the change history", async () => {
    const { call, manager, cook } = alone;
    const copy = await call("/roster/copy-week", manager, "POST", { siteId: ids.site, from: "2027-01-04", to: "2027-01-11" });
    expect(copy.status).toBe(201);
    // Ann's evening and Bob's one remaining morning; the two taken off are not copied.
    const done = await json<{ copied: number; open: number; batchId: string }>(copy);
    expect(done).toMatchObject({ copied: 2, open: 0 });
    const next = `/roster?from=2027-01-11&to=2027-01-17`;
    expect((await json<{ shifts: Shift[] }>(await call(next, manager))).shifts.map((s) => [s.day, s.staffId, s.state])).toEqual([
      ["2027-01-11", ids.ann, "never"],
      ["2027-01-12", ids.bob, "never"],
    ]);
    // The roster is the planners': ordinary staff can't undo a save that changed it.
    expect((await call(`/history/${done.batchId}/undo`, cook, "POST")).status).toBe(403);
    expect((await call(`/history/${done.batchId}/undo`, manager, "POST")).status).toBe(200);
    expect((await json<{ shifts: Shift[] }>(await call(next, manager))).shifts).toEqual([]);
  });

  it("take a move by hand: only the day, or only the person, with the same refusals and checks as the form", async () => {
    const { call, manager, cook } = alone;
    const make = async (body: Record<string, unknown>) =>
      (await json<{ shift: Shift }>(await call("/shifts", manager, "POST", { siteId: ids.site, ...body }))).shift.id;
    // 1 March 2027 is a Monday. Ann works that evening until 23:00, and Thursday morning from 06:00.
    await make({ staffId: ids.ann, day: "2027-03-01", start: "18:00", end: "23:00" });
    const early = await make({ staffId: ids.ann, day: "2027-03-04", start: "06:00", end: "10:00" });
    const bobs = await make({ staffId: ids.bob, day: "2027-03-02", start: "06:00", end: "10:00" });

    // Dropped on Tuesday: the times, the person and the site stay.
    const moved = await json<{ shift: Shift; changed: number }>(await call(`/shifts/${early}`, manager, "PUT", { day: "2027-03-02" }));
    expect(moved).toMatchObject({ changed: 1, shift: { day: "2027-03-02", start: "06:00", end: "10:00", staffId: ids.ann } });
    // 23:00 to 06:00 is 7 hours of rest: the check says so about the moved shift at once, before any publish.
    const found = await json<{ findings: { check: string; shiftId: string; level: string }[] }>(
      await call(`/roster/checks?from=2027-03-02&to=2027-03-02&siteId=${ids.site}`, manager),
    );
    expect(found.findings.filter((f) => f.shiftId === early).map((f) => [f.check, f.level])).toContainEqual(["rest_daily", "warn"]);

    // Dropped on a person who works then: refused, and nothing changed.
    const busy = await call(`/shifts/${bobs}`, manager, "PUT", { staffId: ids.ann });
    expect(busy.status).toBe(400);
    expect(await json(busy)).toMatchObject({ field: "staffId", error: expect.stringContaining("Ann already works on 2027-03-02") });
    expect(await json(await call(`/shifts/${bobs}`, manager))).toMatchObject({ staffId: ids.bob, day: "2027-03-02" });
    // Dropped on "nobody yet", then on a day where Bob is free.
    expect(await json(await call(`/shifts/${bobs}`, manager, "PUT", { staffId: null }))).toMatchObject({ shift: { staffId: null } });
    expect(await json(await call(`/shifts/${bobs}`, manager, "PUT", { staffId: ids.bob }))).toMatchObject({ shift: { staffId: ids.bob } });
    expect(await json(await call(`/shifts/${bobs}`, manager, "PUT", { day: "2027-03-05" }))).toMatchObject({
      shift: { day: "2027-03-05", staffId: ids.bob },
    });
    expect((await call(`/shifts/${early}`, manager, "PUT", { day: "next week" })).status).toBe(400);
    expect((await call(`/shifts/${early}`, cook, "PUT", { day: "2027-03-03" })).status).toBe(403);
  });
});
