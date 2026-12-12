import { describe, expect, it } from "vitest";
import { addDays, dayOf, daysBetween, formatTime, isDay, mondayOf, parseTime, weekdayOf } from "../src/index.ts";

describe("days", () => {
  it("knows a real calendar day", () => {
    expect(isDay("2027-01-31")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2027-02-29")).toBe(false);
    expect(isDay("2027-1-31")).toBe(false);
    expect(isDay("31-01-2027")).toBe(false);
    expect(isDay(20270131)).toBe(false);
    expect(isDay(null)).toBe(false);
    expect(dayOf("2027-03-01", "day")).toBe("2027-03-01");
    expect(() => dayOf("tomorrow", "day")).toThrow("Use a date like 2027-01-31.");
  });
  it("names the field of a wrong day", () => {
    try {
      dayOf("", "from");
      expect.unreachable();
    } catch (e) {
      expect((e as { field?: string }).field).toBe("from");
    }
  });
  it("counts days across months, years and the clock change", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 2)).toBe("2028-03-01");
    // 28 March 2027 is the day clocks go forward in Brussels: still one day.
    expect(addDays("2027-03-27", 2)).toBe("2027-03-29");
    expect(daysBetween("2027-03-27", "2027-03-29")).toBe(2);
    expect(daysBetween("2027-01-01", "2027-12-31")).toBe(364);
    expect(daysBetween("2027-01-10", "2027-01-03")).toBe(-7);
  });
  it("starts the week on Monday", () => {
    // 15 January 2027 is a Friday.
    expect(weekdayOf("2027-01-15")).toBe(4);
    expect(weekdayOf("2027-01-11")).toBe(0);
    expect(weekdayOf("2027-01-17")).toBe(6);
    expect(mondayOf("2027-01-15")).toBe("2027-01-11");
    expect(mondayOf("2027-01-11")).toBe("2027-01-11");
    expect(mondayOf("2027-01-17")).toBe("2027-01-11");
    // A week that starts in the year before.
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });
});

describe("times of day", () => {
  it("reads hours and minutes", () => {
    expect(parseTime("18:30", "start")).toBe(1110);
    expect(parseTime("9:05", "start")).toBe(545);
    expect(parseTime(" 00:00 ", "start")).toBe(0);
    expect(parseTime("23:59", "start")).toBe(1439);
  });
  it("refuses what is not a time of day", () => {
    for (const wrong of ["24:00", "18:60", "18.30", "1830", "", "6pm", 1110, null]) {
      expect(() => parseTime(wrong, "end"), String(wrong)).toThrow("Give the time as hours and minutes, such as 18:30.");
    }
  });
  it("writes minutes as a time, past midnight too", () => {
    expect(formatTime(0)).toBe("00:00");
    expect(formatTime(545)).toBe("09:05");
    expect(formatTime(1439)).toBe("23:59");
    expect(formatTime(1440)).toBe("00:00");
    expect(formatTime(1500)).toBe("01:00");
  });
});
