import { describe, expect, it } from "vitest";
import { easter, holidaysBetween, holidaysOf, knowsHolidays } from "../src/index.ts";

describe("public holidays", () => {
  it("finds Easter Sunday", () => {
    // From the calendar: early, late and ordinary years.
    expect(easter(2008)).toBe("2008-03-23");
    expect(easter(2024)).toBe("2024-03-31");
    expect(easter(2025)).toBe("2025-04-20");
    expect(easter(2026)).toBe("2026-04-05");
    expect(easter(2027)).toBe("2027-03-28");
    expect(easter(2028)).toBe("2028-04-16");
    expect(easter(2038)).toBe("2038-04-25");
  });
  it("lists Belgium's ten legal holidays in order", () => {
    expect(holidaysOf("BE", 2027)).toEqual([
      { day: "2027-01-01", name: "New Year's Day" },
      { day: "2027-03-29", name: "Easter Monday" },
      { day: "2027-05-01", name: "Labour Day" },
      // Thursday, 39 days after Easter; Whit Monday is 50 days after.
      { day: "2027-05-06", name: "Ascension Day" },
      { day: "2027-05-17", name: "Whit Monday" },
      { day: "2027-07-21", name: "National Day" },
      { day: "2027-08-15", name: "Assumption" },
      { day: "2027-11-01", name: "All Saints' Day" },
      { day: "2027-11-11", name: "Armistice Day" },
      { day: "2027-12-25", name: "Christmas Day" },
    ]);
    expect(
      holidaysOf("be", 2026)
        .map((h) => h.day)
        .slice(1, 5),
    ).toEqual(["2026-04-06", "2026-05-01", "2026-05-14", "2026-05-25"]);
  });
  it("gives the holidays of a range, across the year's end", () => {
    expect(holidaysBetween("BE", "2026-12-21", "2027-01-03")).toEqual([
      { day: "2026-12-25", name: "Christmas Day" },
      { day: "2027-01-01", name: "New Year's Day" },
    ]);
    expect(holidaysBetween("BE", "2027-05-01", "2027-05-01").map((h) => h.name)).toEqual(["Labour Day"]);
    expect(holidaysBetween("BE", "2027-02-01", "2027-02-28")).toEqual([]);
  });
  it("marks none for a country it has no list for, and says so", () => {
    expect(knowsHolidays("BE")).toBe(true);
    expect(knowsHolidays("NL")).toBe(false);
    expect(holidaysOf("NL", 2027)).toEqual([]);
    expect(holidaysBetween("US", "2027-01-01", "2027-12-31")).toEqual([]);
  });
});
