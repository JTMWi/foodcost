import { describe, expect, it } from "vitest";
import { absMinute, businessDayOf, localOf, momentOf } from "../src/index.ts";

/* A moment on a site's own wall clock, worked by hand: Brussels is one hour ahead of UTC in winter, two in summer. */
describe("local time", () => {
  it("reads the day and minute on the site's clock", () => {
    expect(localOf(Date.UTC(2027, 0, 4, 8, 0), "Europe/Brussels")).toEqual({ day: "2027-01-04", minute: 9 * 60 });
    expect(localOf(Date.UTC(2027, 6, 4, 8, 0), "Europe/Brussels")).toEqual({ day: "2027-07-04", minute: 10 * 60 });
    // 23:30 UTC in winter is already the next day in Brussels.
    expect(localOf(Date.UTC(2027, 0, 4, 23, 30), "Europe/Brussels")).toEqual({ day: "2027-01-05", minute: 30 });
    // Midnight shows as 00:00, never 24:00.
    expect(localOf(Date.UTC(2027, 0, 3, 23, 0), "Europe/Brussels")).toEqual({ day: "2027-01-04", minute: 0 });
  });
  it("turns a wall-clock time back into a moment, winter and summer", () => {
    expect(momentOf("2027-01-04", 9 * 60, "Europe/Brussels")).toBe(Date.UTC(2027, 0, 4, 8, 0));
    expect(momentOf("2027-07-04", 10 * 60, "Europe/Brussels")).toBe(Date.UTC(2027, 6, 4, 8, 0));
    expect(momentOf("2027-01-05", 30, "Europe/Brussels")).toBe(Date.UTC(2027, 0, 4, 23, 30));
    expect(momentOf("2027-01-04", 9 * 60, "UTC")).toBe(Date.UTC(2027, 0, 4, 9, 0));
  });
  it("round trips every quarter hour of an ordinary day and of the autumn change", () => {
    for (const day of ["2027-01-04", "2027-10-31"])
      for (let m = 0; m < 1440; m += 15) {
        if (day === "2027-10-31" && m >= 120 && m < 180) continue; // 02:00 to 03:00 happens twice that night
        expect(localOf(momentOf(day, m, "Europe/Brussels"), "Europe/Brussels")).toEqual({ day, minute: m });
      }
  });
  it("counts minutes across midnight from an origin day", () => {
    expect(absMinute("2027-01-04", "2027-01-05", 30)).toBe(1440 + 30);
    expect(absMinute("2027-01-04", "2027-01-03", 1380)).toBe(-60);
  });
  it("keeps the small hours with the evening before", () => {
    const night = Date.UTC(2027, 0, 5, 0, 30); // 01:30 in Brussels, business day starts at 05:00
    expect(businessDayOf(night, "Europe/Brussels", 300)).toBe("2027-01-04");
    expect(businessDayOf(Date.UTC(2027, 0, 5, 4, 30), "Europe/Brussels", 300)).toBe("2027-01-05");
  });
});
