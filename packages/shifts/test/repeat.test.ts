import { describe, expect, it } from "vitest";
import { MAX_OCCURRENCES, occurrences, repeatOf } from "../src/index.ts";

/* 4 January 2027 is a Monday. */
describe("a repeating shift", () => {
  it("falls on every day until the last day, both included", () => {
    const r = repeatOf({ every: "day", until: "2027-01-08" }, "2027-01-04");
    expect(r).toEqual({ every: "day", interval: 1, startsOn: "2027-01-04", endsOn: "2027-01-08", count: null });
    expect(occurrences(r)).toEqual(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]);
  });
  it("falls on the same weekday every week, or every second one", () => {
    expect(occurrences(repeatOf({ every: "week", count: 3 }, "2027-01-04"))).toEqual(["2027-01-04", "2027-01-11", "2027-01-18"]);
    expect(occurrences(repeatOf({ every: "week", interval: 2, until: "2027-02-01" }, "2027-01-04"))).toEqual([
      "2027-01-04",
      "2027-01-18",
      "2027-02-01",
    ]);
    // The last day is not itself a shift when it is another weekday.
    expect(occurrences(repeatOf({ every: "week", until: "2027-01-17" }, "2027-01-04"))).toEqual(["2027-01-04", "2027-01-11"]);
  });
  it("stops at whichever comes first, the last day or the number of times", () => {
    expect(occurrences(repeatOf({ every: "day", until: "2027-01-31", count: 2 }, "2027-01-04"))).toEqual(["2027-01-04", "2027-01-05"]);
    expect(occurrences(repeatOf({ every: "day", until: "2027-01-05", count: 9 }, "2027-01-04"))).toEqual(["2027-01-04", "2027-01-05"]);
  });
  it("falls on the same day of each month and skips a month without it", () => {
    expect(occurrences(repeatOf({ every: "month", count: 3 }, "2027-01-15"))).toEqual(["2027-01-15", "2027-02-15", "2027-03-15"]);
    // No 31 February, April or June.
    expect(occurrences(repeatOf({ every: "month", until: "2027-07-31" }, "2027-01-31"))).toEqual([
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
      "2027-07-31",
    ]);
    expect(occurrences(repeatOf({ every: "month", until: "2027-02-28" }, "2027-01-31"))).toEqual(["2027-01-31"]);
    // Across the year's end.
    expect(occurrences(repeatOf({ every: "month", count: 3 }, "2027-11-30"))).toEqual(["2027-11-30", "2027-12-30", "2028-01-30"]);
  });
  it("needs an end", () => {
    expect(() => repeatOf({ every: "week" }, "2027-01-04")).toThrow("Say until which day it repeats, or how many times.");
    expect(() => repeatOf({ every: "week", until: "" }, "2027-01-04")).toThrow(/until which day/);
  });
  it("refuses what makes no sense", () => {
    const from = "2027-01-04";
    expect(() => repeatOf({ every: "year", count: 2 }, from)).toThrow("Choose how it repeats: every day, week or month.");
    expect(() => repeatOf({ every: "week", interval: 5, count: 2 }, from)).toThrow("Repeat every 1, 2, 3 or 4.");
    expect(() => repeatOf({ every: "week", interval: 1.5, count: 2 }, from)).toThrow("Repeat every 1, 2, 3 or 4.");
    expect(() => repeatOf({ every: "day", interval: 2, count: 2 }, from)).toThrow(
      "Days can't be skipped: repeat every day, or by the week.",
    );
    expect(() => repeatOf({ every: "day", until: "2027-01-03" }, from)).toThrow("The last day can't be before the first shift.");
    expect(() => repeatOf({ every: "day", until: "soon" }, from)).toThrow("Use a date like 2027-01-31.");
    expect(() => repeatOf({ every: "day", count: 1 }, from)).toThrow(/whole number from 2 to 366/);
    expect(() => repeatOf({ every: "day", count: "3" }, from)).toThrow(/whole number from 2 to 366/);
  });
  it("never makes more than a year of days", () => {
    expect(MAX_OCCURRENCES).toBe(366);
    expect(() => repeatOf({ every: "day", until: "2028-01-05" }, "2027-01-04")).toThrow(
      "That makes more than 366 shifts. Choose an earlier last day.",
    );
    // 4 January 2027 to 4 January 2028 is 366 days counted from both ends.
    expect(occurrences(repeatOf({ every: "day", until: "2028-01-04" }, "2027-01-04"))).toHaveLength(366);
    // Weeks reach much further before the limit.
    expect(occurrences(repeatOf({ every: "week", interval: 4, until: "2029-12-31" }, "2027-01-04"))).toHaveLength(40);
  });
  it("names the field that is wrong", () => {
    try {
      repeatOf({ every: "week", interval: 9, count: 2 }, "2027-01-04");
      expect.unreachable();
    } catch (e) {
      expect((e as { field?: string }).field).toBe("repeat.interval");
    }
  });
});
