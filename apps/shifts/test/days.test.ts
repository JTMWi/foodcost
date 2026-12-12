import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  firstOfMonth,
  firstOfQuarter,
  hoursOf,
  isDay,
  yearAfter,
  lastOfMonth,
  mondayOf,
  today,
  weekdayName,
} from "../src/days.ts";
import {
  anchorOf,
  applyFilters,
  filtering,
  gridOf,
  loadFilters,
  loadSite,
  NO_FILTERS,
  pendingOf,
  saveFilters,
  saveSite,
  spanOf,
  stepOf,
  sumOf,
  type Shift,
} from "../src/roster.ts";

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
  it("finds the ends of a month and the start of a quarter", () => {
    expect(firstOfMonth("2027-01-31")).toBe("2027-01-01");
    expect(lastOfMonth("2027-01-15")).toBe("2027-01-31");
    expect(lastOfMonth("2027-02-10")).toBe("2027-02-28");
    expect(lastOfMonth("2028-02-10")).toBe("2028-02-29");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-01");
    expect(addMonths("2027-01-15", -1)).toBe("2026-12-01");
    expect(addMonths("2027-11-15", 3)).toBe("2028-02-01");
    expect(["2027-01-01", "2027-03-31", "2027-05-20", "2027-09-30", "2027-12-31"].map(firstOfQuarter)).toEqual([
      "2027-01-01",
      "2027-01-01",
      "2027-04-01",
      "2027-07-01",
      "2027-10-01",
    ]);
  });
  it("names the weekdays from Monday", () => {
    expect([0, 4, 6].map((d) => weekdayName(d))).toEqual(["Monday", "Friday", "Sunday"]);
    expect(weekdayName(2, true)).toBe("Wed");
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

describe("the days a view is about", () => {
  it("is the day, its week from Monday, its month or its quarter", () => {
    expect(spanOf("day", "2027-01-06")).toEqual({ from: "2027-01-06", to: "2027-01-06" });
    expect(spanOf("week", "2027-01-06")).toEqual({ from: "2027-01-04", to: "2027-01-10" });
    expect(spanOf("month", "2027-01-15")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(spanOf("quarter", "2027-05-20")).toEqual({ from: "2027-04-01", to: "2027-06-30" });
    expect(spanOf("quarter", "2027-12-31")).toEqual({ from: "2027-10-01", to: "2027-12-31" });
  });
  it("shows a month and a quarter in whole weeks", () => {
    // 1 January 2027 is a Friday and the 31st a Sunday.
    expect(gridOf("month", "2027-01-15")).toEqual({ from: "2026-12-28", to: "2027-01-31" });
    // 1 April 2027 is a Thursday, 30 June a Wednesday.
    expect(gridOf("quarter", "2027-05-20")).toEqual({ from: "2027-03-29", to: "2027-07-04" });
    expect(gridOf("week", "2027-01-06")).toEqual({ from: "2027-01-04", to: "2027-01-10" });
    expect(gridOf("day", "2027-01-06")).toEqual({ from: "2027-01-06", to: "2027-01-06" });
  });
  it("steps a day, a week, a month or a quarter at a time", () => {
    expect([stepOf("day", "2027-01-31", 1), stepOf("day", "2027-01-01", -1)]).toEqual(["2027-02-01", "2026-12-31"]);
    expect([stepOf("week", "2027-01-06", 1), stepOf("week", "2027-01-06", -1)]).toEqual(["2027-01-11", "2026-12-28"]);
    expect([stepOf("month", "2027-01-31", 1), stepOf("month", "2027-01-31", -1)]).toEqual(["2027-02-01", "2026-12-01"]);
    expect([stepOf("quarter", "2027-05-20", 1), stepOf("quarter", "2027-05-20", -1)]).toEqual(["2027-07-01", "2027-01-01"]);
  });
  it("opens another view on today when today is in sight, else on the first day shown", () => {
    expect(anchorOf("week", "2027-01-06", "2027-01-08")).toBe("2027-01-08");
    expect(anchorOf("week", "2027-01-06", "2027-02-01")).toBe("2027-01-04");
    expect(anchorOf("month", "2027-01-15", "2027-01-31")).toBe("2027-01-31");
    expect(anchorOf("quarter", "2027-05-20", "2026-12-11")).toBe("2027-04-01");
  });
  it("sums a day or a week: shifts taken off are not work, but they still wait for a publish", () => {
    // a, b and d are 4 hours each and c is open; e was taken off.
    expect(sumOf(all)).toEqual({ shifts: 4, open: 1, minutes: 960, pending: 3 });
    expect(sumOf([])).toEqual({ shifts: 0, open: 0, minutes: 0, pending: 0 });
  });
});

describe("a year after", () => {
  it("keeps the day, and moves a leap day on", () => {
    expect(yearAfter("2027-01-05")).toBe("2028-01-05");
    expect(yearAfter("2028-02-29")).toBe("2029-03-01");
  });
});
