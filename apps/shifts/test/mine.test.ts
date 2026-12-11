import { describe, expect, it } from "vitest";
import {
  appliesOn,
  clock,
  inTheWay,
  inTheWayOf,
  lookAhead,
  minutesOf,
  tellOf,
  timesOf,
  type Availability,
  type Change,
} from "../src/mine.ts";
import type { Told } from "../src/roster.ts";

/* The rules the staff screens share. 4 January 2027 is a Monday (weekday 0). */
const told = (patch: Partial<Told>): Told => ({
  siteId: "s1",
  positionId: null,
  staffId: "me",
  day: "2027-01-04",
  startMin: 540,
  endMin: 780,
  breakMin: 0,
  note: null,
  ...patch,
});
const entry = (patch: Partial<Availability>): Availability => ({
  id: "a",
  staffId: "me",
  kind: "unavailable",
  day: null,
  weekday: null,
  startsOn: null,
  endsOn: null,
  start: null,
  end: null,
  startMin: null,
  endMin: null,
  note: null,
  ...patch,
});

describe("times of a shift", () => {
  it("writes minutes as a clock, past midnight too", () => {
    expect(clock(0)).toBe("00:00");
    expect(clock(545)).toBe("09:05");
    expect(clock(1380)).toBe("23:00");
    // 25 hours after midnight is 01:00 the next day.
    expect(clock(1500)).toBe("01:00");
    expect(timesOf({ startMin: 1080, endMin: 1500 })).toBe("18:00–01:00");
  });
  it("reads a typed time, and nothing else", () => {
    expect(minutesOf("09:30")).toBe(570);
    expect(minutesOf(" 9:05 ")).toBe(545);
    expect(minutesOf("24:00")).toBeNull();
    expect(minutesOf("12:60")).toBeNull();
    expect(minutesOf("noon")).toBeNull();
    expect(minutesOf("")).toBeNull();
  });
  it("looks six weeks ahead, today included", () => {
    expect(lookAhead("2027-01-04")).toEqual({ from: "2027-01-04", to: "2027-02-14" });
  });
});

describe("what a publish means for one person", () => {
  const change = (before: Told | null, after: Told | null, kind: Change["kind"] = "changed"): Change => ({
    shiftId: "x",
    kind,
    before,
    after,
  });
  it("is a new shift when it wasn't theirs before", () => {
    expect(tellOf(change(null, told({}), "new"), "me")).toEqual({ kind: "new", shift: told({}), was: null });
    // An open shift given to them, or someone else's.
    expect(tellOf(change(told({ staffId: null }), told({})), "me")?.kind).toBe("new");
    expect(tellOf(change(told({ staffId: "bob" }), told({})), "me")?.kind).toBe("new");
  });
  it("is a change when it was and stays theirs", () => {
    const was = told({});
    const now = told({ startMin: 600 });
    expect(tellOf(change(was, now), "me")).toEqual({ kind: "changed", shift: now, was });
  });
  it("is gone when it was taken off or given to someone else", () => {
    expect(tellOf(change(told({}), null, "removed"), "me")).toEqual({ kind: "gone", shift: told({}), was: null });
    expect(tellOf(change(told({}), told({ staffId: "bob" })), "me")?.kind).toBe("gone");
    expect(tellOf(change(told({}), told({ staffId: null })), "me")?.kind).toBe("gone");
  });
  it("is nothing when it never was theirs", () => {
    expect(tellOf(change(told({ staffId: "bob" }), told({ staffId: "cy" })), "me")).toBeNull();
    expect(tellOf(change(null, told({ staffId: null }), "new"), "me")).toBeNull();
  });
});

describe("what someone said about a day", () => {
  it("is about one day, or a weekday between two days", () => {
    expect(appliesOn(entry({ day: "2027-01-05" }), "2027-01-05")).toBe(true);
    expect(appliesOn(entry({ day: "2027-01-05" }), "2027-01-06")).toBe(false);
    const mondays = entry({ weekday: 0, startsOn: "2027-01-05", endsOn: "2027-01-18" });
    // Mondays are 4, 11, 18 and 25 January.
    expect(["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-01-12"].map((d) => appliesOn(mondays, d))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });
  it("is in the way when it says can't and the times touch the shift", () => {
    const shift = { startMin: 600, endMin: 840 };
    expect(inTheWay(entry({}), shift)).toBe(true);
    expect(inTheWay(entry({ kind: "available" }), shift)).toBe(false);
    expect(inTheWay(entry({ startMin: 480, endMin: 600 }), shift)).toBe(false);
    expect(inTheWay(entry({ startMin: 480, endMin: 601 }), shift)).toBe(true);
  });
  it("finds the entries in the way of a shift as typed", () => {
    const entries = [
      entry({ id: "mornings", weekday: 0, startMin: 540, endMin: 720 }),
      entry({ id: "tuesday", day: "2027-01-05" }),
      entry({ id: "late", weekday: 0, startMin: 1410, endMin: 1500 }),
      entry({ id: "would", kind: "available", weekday: 0 }),
    ];
    const ids = (day: string, start: string, end: string) => inTheWayOf(entries, day, start, end).map((a) => a.id);
    expect(ids("2027-01-04", "10:00", "14:00")).toEqual(["mornings"]);
    expect(ids("2027-01-04", "12:00", "16:00")).toEqual([]);
    // 22:00 to 02:00 runs past midnight and meets the late entry (23:30 to 01:00).
    expect(ids("2027-01-04", "22:00", "02:00")).toEqual(["late"]);
    expect(ids("2027-01-05", "10:00", "14:00")).toEqual(["tuesday"]);
    // Nothing to say until both times are typed.
    expect(ids("2027-01-04", "10:00", "")).toEqual([]);
  });
});
