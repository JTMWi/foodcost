import { describe, expect, it } from "vitest";
import { formatDay, hoursText, parseDay, parseHours, readHours, storeHours } from "../src/index.ts";

/* Opening hours as people type them, one text per weekday. */
describe("opening hours", () => {
  it("reads a day in the ways people write times", () => {
    expect(parseDay("11:30-14:30, 18:00-23:00", "d")).toEqual([
      { from: "11:30", to: "14:30" },
      { from: "18:00", to: "23:00" },
    ]);
    expect(parseDay("9 - 17", "d")).toEqual([{ from: "09:00", to: "17:00" }]);
    expect(parseDay("9h30 to 12.15 and 13h–17h", "d")).toEqual([
      { from: "09:30", to: "12:15" },
      { from: "13:00", to: "17:00" },
    ]);
    expect(parseDay("", "d")).toEqual([]);
    expect(parseDay("   ", "d")).toEqual([]);
    expect(parseDay(null, "d")).toEqual([]);
  });

  it("lets the last period of a day run past midnight", () => {
    expect(parseDay("18:00-02:00", "d")).toEqual([{ from: "18:00", to: "02:00" }]);
    expect(parseDay("17:00-24:00", "d")).toEqual([{ from: "17:00", to: "00:00" }]);
    expect(parseDay("11-14, 18-1", "d")).toEqual([
      { from: "11:00", to: "14:00" },
      { from: "18:00", to: "01:00" },
    ]);
    expect(() => parseDay("18-2, 3-5", "d")).toThrow(/past midnight/);
  });

  it("says what is wrong with a day, and names its field", () => {
    const wrong = (text: string) => {
      try {
        parseDay(text, "hours.mon");
      } catch (e) {
        return [(e as Error).message, (e as { field?: string }).field];
      }
      return null;
    };
    expect(wrong("open")).toEqual([
      '"open" isn\'t a period. Write the hours like 11:30-14:30, 18:00-23:00, or leave the day empty when closed.',
      "hours.mon",
    ]);
    expect(wrong("25:00-26:00")![0]).toMatch(/isn't a period/);
    expect(wrong("9:75-10")![0]).toMatch(/isn't a period/);
    expect(wrong("9-12, 11-14")![0]).toMatch(/starts before the period in front of it ends/);
    expect(wrong("9-10, 11-12, 13-14, 15-16")![0]).toBe("Give at most 3 periods for one day.");
  });

  it("keeps the days that are not named, and closes a day that is emptied", () => {
    const week = parseHours({ mon: "9-17", tue: "9-17" });
    expect(week).toEqual({ mon: [{ from: "09:00", to: "17:00" }], tue: [{ from: "09:00", to: "17:00" }] });
    expect(parseHours({ tue: "" }, week)).toEqual({ mon: [{ from: "09:00", to: "17:00" }] });
    expect(parseHours(undefined, week)).toBe(week);
    expect(() => parseHours({ monday: "9-17" })).toThrow(/mon, tue/);
    expect(() => parseHours("9-17")).toThrow(/Write the hours like/);
    expect(() => parseHours([])).toThrow(/Write the hours like/);
  });

  it("stores a week and gives it back as text", () => {
    const stored = storeHours(parseHours({ sat: "18-2", mon: "11:30-14:30,18-23" }));
    expect(stored).toBe('{"mon":[{"from":"11:30","to":"14:30"},{"from":"18:00","to":"23:00"}],"sat":[{"from":"18:00","to":"02:00"}]}');
    expect(hoursText(readHours(stored))).toEqual({
      mon: "11:30-14:30, 18:00-23:00",
      tue: "",
      wed: "",
      thu: "",
      fri: "",
      sat: "18:00-02:00",
      sun: "",
    });
    expect(storeHours({})).toBeNull();
    // Whatever is stored, reading never fails.
    expect(readHours(null)).toEqual({});
    expect(readHours("not json")).toEqual({});
    expect(readHours('{"mon":"9-17","tue":[{"from":"09:00"}],"wed":[{"from":"09:00","to":"12:00"}]}')).toEqual({
      wed: [{ from: "09:00", to: "12:00" }],
    });
    expect(formatDay(undefined)).toBe("");
  });
});
