import { describe, expect, it } from "vitest";
import {
  cleanEntries,
  cleanOutside,
  fallbackMenu,
  fallbackPicture,
  parseWindows,
  pickMenu,
  wallClock,
  type ScheduleEntry,
} from "../src/schedule.ts";

/* Which built menu a screen shows (ADR 0029, phase 6): by day and time on the site's own clock. */
const TZ = "Europe/Brussels";
/** A moment from a wall-clock reading in Brussels (winter time, UTC+1): the tests that need summer say so. */
const at = (iso: string) => Date.parse(iso);

const lunch: ScheduleEntry = { menuId: "lunch", days: ["mon", "tue", "wed", "thu", "fri"], windows: "11:30-14:30" };
const dinner: ScheduleEntry = { menuId: "dinner", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], windows: "18:00-23:00" };
const late: ScheduleEntry = { menuId: "late", days: ["fri", "sat"], windows: "23:00-02:00" };

describe("opening-hours style times", () => {
  it("reads a day as minutes, an empty text as the whole day, and says what is wrong", () => {
    expect(parseWindows("11:30-14:30, 18:00-23:00")).toEqual([
      { from: 690, to: 870 },
      { from: 1080, to: 1380 },
    ]);
    expect(parseWindows("")).toEqual([{ from: 0, to: 1440 }]);
    expect(parseWindows("9-17h")).toEqual([{ from: 540, to: 1020 }]);
    expect(() => parseWindows("lunchtime")).toThrow(/isn't a time/);
    expect(() => parseWindows("1-2, 3-4, 5-6, 7-8, 9-10")).toThrow(/at most 4/);
  });
});

describe("picking the menu", () => {
  it("finds the window that holds the moment, on the site's clock", () => {
    // Wednesday 2027-01-13: 12:00 and 19:30 in Brussels; 14:30 itself is already outside lunch.
    expect(wallClock(at("2027-01-13T11:00:00Z"), TZ)).toEqual({ day: 2, minute: 720 });
    expect(pickMenu([lunch, dinner], at("2027-01-13T11:00:00Z"), TZ)).toBe("lunch");
    expect(pickMenu([lunch, dinner], at("2027-01-13T18:30:00Z"), TZ)).toBe("dinner");
    expect(pickMenu([lunch, dinner], at("2027-01-13T13:30:00Z"), TZ)).toBeNull();
    expect(pickMenu([lunch, dinner], at("2027-01-13T10:29:00Z"), TZ)).toBeNull(); // 11:29
    expect(pickMenu([lunch, dinner], at("2027-01-13T10:30:00Z"), TZ)).toBe("lunch"); // 11:30 exactly
  });

  it("uses the days named: lunch is not served on Saturday", () => {
    expect(pickMenu([lunch, dinner], at("2027-01-16T11:00:00Z"), TZ)).toBeNull(); // Saturday 12:00
    expect(pickMenu([lunch, dinner], at("2027-01-16T18:30:00Z"), TZ)).toBe("dinner");
  });

  it("lets the first line that fits win", () => {
    const all: ScheduleEntry = { menuId: "all", days: ["wed"], windows: "" };
    expect(pickMenu([lunch, all], at("2027-01-13T11:00:00Z"), TZ)).toBe("lunch");
    expect(pickMenu([all, lunch], at("2027-01-13T11:00:00Z"), TZ)).toBe("all");
  });

  it("carries a window past midnight into the next morning, for the day it began", () => {
    // Friday 23:30 and Saturday 01:30 are both "late"; Saturday 02:00 is not; Sunday 01:30 is (Saturday's late window).
    expect(pickMenu([late], at("2027-01-15T22:30:00Z"), TZ)).toBe("late");
    expect(pickMenu([late], at("2027-01-16T00:30:00Z"), TZ)).toBe("late");
    expect(pickMenu([late], at("2027-01-16T01:00:00Z"), TZ)).toBeNull();
    expect(pickMenu([late], at("2027-01-17T00:30:00Z"), TZ)).toBe("late");
    // Thursday night did not start a late window, so Friday 01:30 shows nothing.
    expect(pickMenu([late], at("2027-01-15T00:30:00Z"), TZ)).toBeNull();
    // Sunday into Monday for a Sunday window wraps the week.
    expect(pickMenu([{ menuId: "x", days: ["sun"], windows: "22:00-01:00" }], at("2027-01-17T23:30:00Z"), TZ)).toBe("x");
  });

  it("follows the wall clock over a daylight-saving change, so the menu changes at the typed time on that day too", () => {
    // Clocks go forward on Sunday 2027-03-28 at 02:00 (01:00 UTC). Dinner at 18:00 is 17:00 UTC that evening (UTC+2), not 18:00.
    const sunday = [{ menuId: "dinner", days: ["sun" as const], windows: "18:00-23:00" }];
    expect(pickMenu(sunday, at("2027-03-28T15:59:00Z"), TZ)).toBeNull(); // 17:59 summer time
    expect(pickMenu(sunday, at("2027-03-28T16:00:00Z"), TZ)).toBe("dinner"); // 18:00
    // A morning window typed across the missing hour still ends at its typed minute: 01:30 to 03:30 on that night.
    const night = [{ menuId: "night", days: ["sat" as const], windows: "23:00-03:30" }];
    expect(pickMenu(night, at("2027-03-28T01:10:00Z"), TZ)).toBe("night"); // 03:10 summer time
    expect(pickMenu(night, at("2027-03-28T01:40:00Z"), TZ)).toBeNull(); // 03:40
    // Clocks go back on Sunday 2027-10-31 at 03:00 (01:00 UTC): the hour 02:00-03:00 happens twice, and shows the same menu both times.
    const early = [{ menuId: "early", days: ["sun" as const], windows: "02:00-03:00" }];
    expect(pickMenu(early, at("2027-10-31T00:30:00Z"), TZ)).toBe("early"); // 02:30 summer time, the first pass
    expect(pickMenu(early, at("2027-10-31T01:30:00Z"), TZ)).toBe("early"); // second pass, 02:30 winter time
    expect(pickMenu(early, at("2027-10-31T02:00:00Z"), TZ)).toBeNull(); // 03:00
  });
});

describe("what a schedule keeps", () => {
  const ids = new Set(["lunch", "dinner"]);
  it("keeps lines that name your menus and days, and says which line is wrong", () => {
    expect(cleanEntries([{ menuId: "lunch", days: ["tue", "mon", "xyz"], windows: " 11:30-14:30 " }], ids)).toEqual([
      { menuId: "lunch", days: ["mon", "tue"], windows: "11:30-14:30" },
    ]);
    expect(() => cleanEntries([{ menuId: "other", days: ["mon"], windows: "" }], ids)).toThrow(/Line 1: choose one of your menus/);
    expect(() => cleanEntries([{ menuId: "lunch", days: [], windows: "" }], ids)).toThrow(/Line 1: choose at least one day/);
    expect(() => cleanEntries([{ menuId: "lunch", days: ["mon"], windows: "soon" }], ids)).toThrow(/isn't a time/);
    expect(() => cleanEntries("nope", ids)).toThrow(/at least one line/);
  });
  it("shows a notice outside every window only when there is one to show", () => {
    expect(cleanOutside({ kind: "notice", notice: " Closed " })).toEqual({ kind: "notice", notice: "Closed" });
    expect(cleanOutside({ kind: "notice", notice: "" })).toEqual({ kind: "nothing", notice: "" });
    expect(cleanOutside(undefined)).toEqual({ kind: "nothing", notice: "" });
    expect(() => cleanOutside({ kind: "notice", notice: "x".repeat(201) })).toThrow(/200 characters/);
  });
  it("keeps a fallback menu beside the notice, and refuses one that is not the business's on a save", () => {
    const ids = new Set(["lunch"]);
    expect(cleanOutside({ kind: "notice", notice: "Closed", menuId: "lunch" }, ids)).toEqual({
      kind: "notice",
      notice: "Closed",
      menuId: "lunch",
    });
    expect(cleanOutside({ kind: "nothing", menuId: "" }, ids)).toEqual({ kind: "nothing", notice: "" });
    expect(() => cleanOutside({ menuId: "other" }, ids)).toThrow(/Choose one of your menus/);
    // A stored row is read as it is.
    expect(cleanOutside({ menuId: "other" })).toEqual({ kind: "nothing", notice: "", menuId: "other" });
  });
  it("takes a picture as the choice, but never the picture itself from a save's body", () => {
    const picture = { imageId: "img-1", width: 1920, height: 1080 };
    // A save: the kind is kept, the picture is the upload's to set.
    expect(cleanOutside({ kind: "picture", picture }, new Set<string>())).toEqual({ kind: "picture", notice: "" });
    // A stored row is read with its picture; one without an id names none.
    expect(cleanOutside({ kind: "picture", picture })).toEqual({ kind: "picture", notice: "", picture });
    expect(cleanOutside({ kind: "picture", picture: { imageId: "" } })).toEqual({ kind: "picture", notice: "" });
    expect(fallbackPicture({ outside: { kind: "picture", notice: "", picture } })).toEqual(picture);
    expect(fallbackPicture({ outside: { kind: "picture", notice: "" } })).toBeNull();
    expect(fallbackPicture({ outside: { kind: "notice", notice: "Closed", picture } })).toBeNull();
  });
  it("falls back to the schedule's own menu, then to the one fallback the business set, then to nothing", () => {
    const s = (menuId?: string) => ({ outside: { kind: "nothing" as const, notice: "", ...(menuId ? { menuId } : {}) } });
    const mine = s();
    expect(fallbackMenu(mine, [mine, s()])).toBeNull();
    expect(fallbackMenu(mine, [mine, s("lunch")])).toBe("lunch");
    // The same menu on two schedules is still one fallback; two different ones are no answer.
    expect(fallbackMenu(mine, [mine, s("lunch"), s("lunch")])).toBe("lunch");
    expect(fallbackMenu(mine, [mine, s("lunch"), s("dinner")])).toBeNull();
    const own = s("dinner");
    expect(fallbackMenu(own, [own, s("lunch"), s("brunch")])).toBe("dinner");
  });
});
