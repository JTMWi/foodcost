import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/* The new shift form's save: several people, weekdays, and publishing on save. 4 January 2027 is a Monday. */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, unknown>>(r: Response) => (await r.json()) as T;
interface Shift {
  id: string;
  state: string;
  staffId: string | null;
  hideEnd: boolean;
  available: boolean;
}

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.ann = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Ann" }))).id;
  ids.bob = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Bob" }))).id;
}, 60_000);
afterAll(async () => alone.db.close());

describe("saving the new shift form", () => {
  it("makes a draft for each person and publishes none of them by default", async () => {
    const { call, manager } = alone;
    const r = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffIds: [ids.ann, ids.bob],
      day: "2027-01-04",
      start: "10:00",
      end: "14:00",
      hideEnd: true,
    });
    expect(r.status).toBe(201);
    const body = await json<{ shifts: Shift[]; made: number; published: unknown }>(r);
    expect(body.made).toBe(2);
    expect(body.published).toBeNull();
    expect(body.shifts.map((s) => [s.state, s.hideEnd, s.available])).toEqual([
      ["never", true, true],
      ["never", true, true],
    ]);
  });

  it("publishes the new shifts at once when asked, and tells staff only about those", async () => {
    const { call, manager } = alone;
    const r = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffIds: [ids.ann],
      day: "2027-01-12",
      start: "10:00",
      end: "14:00",
      publish: true,
    });
    const body = await json<{ shifts: Shift[]; published: { told: number; blocked: number }; why: string | null }>(r);
    expect(body.published).toEqual({ blocked: 0, told: 1 });
    const week = await json<{ shifts: Shift[] }>(await call("/roster?from=2027-01-04&to=2027-01-17", manager));
    const states = week.shifts.map((s) => s.state).sort();
    // The two drafts of the first test stay drafts; the published one is known to staff.
    expect(states).toEqual(["never", "never", "same"]);
  });

  it("repeats on chosen weekdays and refuses weekdays for a month repeat", async () => {
    const { call, manager } = alone;
    const ok = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffIds: [],
      day: "2027-03-01",
      start: "09:00",
      end: "11:00",
      repeat: { every: "week", until: "2027-03-14", weekdays: [1, 3] },
    });
    expect(ok.status).toBe(201);
    expect((await json<{ made: number }>(ok)).made).toBe(4);
    const bad = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffIds: [],
      day: "2027-03-01",
      start: "09:00",
      end: "11:00",
      repeat: { every: "month", count: 2, weekdays: [1] },
    });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({ field: "repeat.weekdays" });
  });

  it("refuses a person who is not on the list", async () => {
    const { call, manager } = alone;
    const r = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffIds: ["nobody"],
      day: "2027-01-20",
      start: "10:00",
      end: "12:00",
    });
    expect(r.status).toBe(400);
  });

  it("keeps a day as a template and lists day templates with what is in them", async () => {
    const { call, manager } = alone;
    const made = await call("/roster/templates", manager, "POST", { siteId: ids.site, name: "Morning", kind: "day", from: "2027-03-02" });
    expect(made.status).toBe(201);
    expect(await json(made)).toMatchObject({ name: "Morning", kind: "day", shifts: 1 });
    const list = await json<{ templates: { name: string; kind: string; items?: { start_min: number }[] }[] }>(
      await call(`/roster/templates?siteId=${ids.site}&kind=day&items=1`, manager),
    );
    expect(list.templates.map((x) => [x.name, x.kind, x.items?.map((i) => i.start_min)])).toEqual([["Morning", "day", [540]]]);
    const none = await json<{ templates: unknown[] }>(await call(`/roster/templates?siteId=${ids.site}&kind=month`, manager));
    expect(none.templates).toEqual([]);
    const bad = await call("/roster/templates", manager, "POST", { siteId: ids.site, name: "Odd", kind: "year", from: "2027-03-02" });
    expect(bad.status).toBe(400);
  });
});

describe("the Dimona list for one person", () => {
  it("lists only the lines of the person asked for", async () => {
    const { call, owner } = alone;
    // Extras are declared per day: each of their shifts is a line.
    for (const who of [ids.ann, ids.bob]) await call(`/people/${who}/contracts`, owner, "POST", { kind: "extra", startsOn: "2026-01-01" });
    const all = await json<{ lines: { staffId: string }[] }>(await call("/dimona?from=2027-01-01&to=2027-01-31", owner));
    expect(new Set(all.lines.map((l) => l.staffId))).toEqual(new Set([ids.ann, ids.bob]));
    const one = await json<{ lines: { staffId: string }[] }>(await call(`/dimona?from=2027-01-01&to=2027-01-31&staffId=${ids.bob}`, owner));
    expect(one.lines.length).toBeGreaterThan(0);
    expect(one.lines.every((l) => l.staffId === ids.bob)).toBe(true);
    expect(one.lines.length).toBeLessThan(all.lines.length);
    const nobody = await json<{ lines: unknown[] }>(await call("/dimona?from=2027-01-01&to=2027-01-31&staffId=nobody", owner));
    expect(nobody.lines).toEqual([]);
  });
});
