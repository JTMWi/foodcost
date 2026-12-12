import { describe, expect, it } from "vitest";
import { planStarts } from "../src/index.ts";

/* Worked by hand: a dough made at 08:00 (22 min), rests 90 min, is shaped (11 min), rests 45 min, then is baked. */
describe("when the parts of a recipe start", () => {
  it("starts each part after the one before and its rest", () => {
    const starts = planStarts(
      [
        { minutes: 22, restAfter: 90 },
        { minutes: 11, restAfter: 45 },
        { minutes: 5, restAfter: 0 },
      ],
      "2027-01-04",
      480,
    );
    // 08:00, then 480 + 22 + 90 = 592 (09:52), then 592 + 11 + 45 = 648 (10:48).
    expect(starts).toEqual([
      { day: "2027-01-04", startMin: 480 },
      { day: "2027-01-04", startMin: 592 },
      { day: "2027-01-04", startMin: 648 },
    ]);
  });
  it("goes over midnight into the next day, and takes no time for a part with no known minutes", () => {
    const starts = planStarts(
      [
        { minutes: 30, restAfter: 12 * 60 },
        { minutes: null, restAfter: 0 },
        { minutes: 10, restAfter: 0 },
      ],
      "2027-01-04",
      22 * 60,
    );
    // 22:00 + 30 min + 12 h = 1320 + 30 + 720 = 2070 = next day 10:30; the next part follows at once.
    expect(starts).toEqual([
      { day: "2027-01-04", startMin: 1320 },
      { day: "2027-01-05", startMin: 630 },
      { day: "2027-01-05", startMin: 630 },
    ]);
  });
  it("is empty for no parts", () => {
    expect(planStarts([], "2027-01-04", 0)).toEqual([]);
  });
});
