import { describe, expect, it } from "vitest";
import { addDays, hoursOf, isDay, mondayOf, today } from "../src/days.ts";
import { applyFilters, filtering, loadFilters, loadSite, NO_FILTERS, pendingOf, saveFilters, saveSite, type Shift } from "../src/roster.ts";

/* Days, filters and what waits for a publish: the roster's sums, without a screen. 4 January 2027 is a Monday. */
describe("days on the roster", () => {
  it("counts days and finds the Monday of a week", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-01-04", -7)).toBe("2026-12-28");
    expect(mondayOf("2027-01-04")).toBe("2027-01-04");
    expect(mondayOf("2027-01-10")).toBe("2027-01-04");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });
  it("knows a day from something else in an address", () => {
    expect(isDay("2027-01-04")).toBe(true);
    expect(isDay("new")).toBe(false);
    expect(isDay("2027-13-40")).toBe(false);
    expect(isDay(undefined)).toBe(false);
  });
  it("takes today from this device's calendar, not from UTC", () => {
    expect(today(new Date(2027, 0, 4, 0, 30))).toBe("2027-01-04");
    expect(today(new Date(2027, 11, 31, 23, 59))).toBe("2027-12-31");
  });
  it("splits minutes into hours and minutes", () => {
    expect(hoursOf(930)).toEqual({ hours: 15, minutes: 30 });
    expect(hoursOf(600)).toEqual({ hours: 10, minutes: 0 });
    expect(hoursOf(45)).toEqual({ hours: 0, minutes: 45 });
  });
});

const shift = (id: string, patch: Partial<Shift>): Shift => ({
  id,
  siteId: "s1",
  positionId: null,
  staffId: null,
  day: "2027-01-04",
  startMin: 540,
  endMin: 780,
  breakMin: 0,
  note: null,
  start: "09:00",
  end: "13:00",
  minutes: 240,
  seriesId: null,
  state: "same",
  told: null,
  ...patch,
});
const people = [
  { id: "ann", contract: { kind: "fixed" as const } },
  { id: "bob", contract: { kind: "student" as const } },
  { id: "cy", contract: null },
] as Parameters<typeof applyFilters>[2];
const all = [
  shift("a", { staffId: "ann", positionId: "cook", seriesId: "r1" }),
  shift("b", { staffId: "bob", positionId: "cook" }),
  shift("c", { positionId: "server", state: "never" }),
  shift("d", { staffId: "cy", positionId: "server", state: "changed", seriesId: "r2" }),
  shift("e", { staffId: "bob", state: "removed" }),
];
const ids = (f: Partial<typeof NO_FILTERS>) => applyFilters(all, { ...NO_FILTERS, ...f }, people).map((s) => s.id);

describe("roster filters", () => {
  it("show everything when none is set", () => {
    expect(ids({})).toEqual(["a", "b", "c", "d", "e"]);
    expect(filtering(NO_FILTERS)).toBe(false);
    expect(filtering({ ...NO_FILTERS, who: "open" })).toBe(true);
  });
  it("filter on position, person, open shifts, contract type and repeating, each on its own", () => {
    expect(ids({ positionId: "cook" })).toEqual(["a", "b"]);
    expect(ids({ who: "bob" })).toEqual(["b", "e"]);
    expect(ids({ who: "open" })).toEqual(["c"]);
    // An open shift and a person without a contract have no contract type.
    expect(ids({ kind: "student" })).toEqual(["b", "e"]);
    expect(ids({ kind: "flexi" })).toEqual([]);
    expect(ids({ repeat: "repeat" })).toEqual(["a", "d"]);
    expect(ids({ repeat: "once" })).toEqual(["b", "c", "e"]);
  });
  it("combine: every filter that is set must fit", () => {
    expect(ids({ positionId: "cook", kind: "student" })).toEqual(["b"]);
    expect(ids({ positionId: "server", repeat: "repeat" })).toEqual(["d"]);
    expect(ids({ positionId: "cook", who: "open" })).toEqual([]);
    expect(ids({ who: "bob", kind: "student", repeat: "once", positionId: "cook" })).toEqual(["b"]);
  });
  it("are remembered on this device, and a broken memory is no filter", () => {
    window.localStorage.clear();
    expect(loadFilters()).toEqual(NO_FILTERS);
    saveFilters({ positionId: "cook", who: "open", kind: "flexi", repeat: "once" });
    expect(loadFilters()).toEqual({ positionId: "cook", who: "open", kind: "flexi", repeat: "once" });
    window.localStorage.setItem("shifts.roster.filters", '{"positionId":7,"kind":"boss","repeat":"always","who":"bob"}');
    expect(loadFilters()).toEqual({ positionId: "", who: "bob", kind: "", repeat: "" });
    window.localStorage.setItem("shifts.roster.filters", "not json");
    expect(loadFilters()).toEqual(NO_FILTERS);
    expect(loadSite()).toBe("");
    saveSite("s2");
    expect(loadSite()).toBe("s2");
  });
});

describe("what waits for a publish", () => {
  it("counts new, changed and taken off, and leaves out what staff already know", () => {
    expect(pendingOf(all)).toEqual({ new: 1, changed: 1, removed: 1, total: 3 });
    expect(pendingOf([all[0]!, all[1]!])).toEqual({ new: 0, changed: 0, removed: 0, total: 0 });
    expect(pendingOf([])).toEqual({ new: 0, changed: 0, removed: 0, total: 0 });
  });
});
