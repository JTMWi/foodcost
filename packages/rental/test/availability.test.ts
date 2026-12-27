import { describe, expect, it } from "vitest";
import { dayStart, freePerDay, freeUnits, nextDay, peakUse } from "../src/availability.ts";

const H = 3_600_000;
const at = (h: number) => Date.UTC(2026, 11, 22, h);

describe("how many are in use", () => {
  it("counts claims that overlap the period and leaves out the rest", () => {
    const claims = [{ from: at(10), to: at(12), qty: 4 }];
    expect(peakUse(claims, 0, at(11), at(13))).toBe(4);
    expect(peakUse(claims, 0, at(12), at(14))).toBe(0);
    expect(peakUse(claims, 0, at(8), at(10))).toBe(0);
  });

  it("adds claims that are out at the same time, and not ones that are back to back", () => {
    const together = [
      { from: at(10), to: at(13), qty: 3 },
      { from: at(12), to: at(14), qty: 2 },
    ];
    expect(peakUse(together, 0, at(9), at(15))).toBe(5);
    const backToBack = [
      { from: at(10), to: at(12), qty: 3 },
      { from: at(12), to: at(14), qty: 3 },
    ];
    expect(peakUse(backToBack, 0, at(9), at(15))).toBe(3);
  });

  it("holds an item back after a rental for its buffer, and holds the period asked for to the same rule", () => {
    const van = [{ from: at(10), to: at(12), qty: 1 }];
    // Back at 12:00, kept back until 13:00.
    expect(freeUnits(1, van, H, at(12), at(14))).toBe(0);
    expect(freeUnits(1, van, H, at(13), at(15))).toBe(1);
    // A rental that ends at 09:30 would leave the van no time before 10:00; one that ends at 09:00 does.
    expect(freeUnits(1, van, H, at(8), at(9) + 30 * 60_000)).toBe(0);
    expect(freeUnits(1, van, H, at(8), at(9))).toBe(1);
  });
});

describe("how many are free", () => {
  it("takes the most in use from the total and never goes below zero", () => {
    expect(freeUnits(10, [{ from: at(10), to: at(12), qty: 4 }], 0, at(11), at(13))).toBe(6);
    expect(freeUnits(2, [{ from: at(10), to: at(12), qty: 5 }], 0, at(11), at(13))).toBe(0);
    expect(freeUnits(10, [], 0, at(11), at(13))).toBe(10);
  });

  it("answers for each day on its own", () => {
    const day = (d: number) => ({ day: `2026-12-${d}`, from: Date.UTC(2026, 11, d), to: Date.UTC(2026, 11, d + 1) });
    const claims = [{ from: Date.UTC(2026, 11, 23, 18), to: Date.UTC(2026, 11, 24, 6), qty: 7 }];
    expect(freePerDay(10, claims, 0, [day(22), day(23), day(24), day(25)])).toEqual([
      { day: "2026-12-22", free: 10 },
      { day: "2026-12-23", free: 3 },
      { day: "2026-12-24", free: 3 },
      { day: "2026-12-25", free: 10 },
    ]);
  });
});

describe("days on the wall clock", () => {
  it("starts a day at midnight where the item is kept, winter and summer", () => {
    expect(new Date(dayStart("2026-12-22", "Europe/Brussels")).toISOString()).toBe("2026-12-21T23:00:00.000Z");
    expect(new Date(dayStart("2026-07-01", "Europe/Brussels")).toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(new Date(dayStart("2026-12-22", "UTC")).toISOString()).toBe("2026-12-22T00:00:00.000Z");
  });

  it("makes the day the clocks change 23 hours long", () => {
    const start = dayStart("2026-03-29", "Europe/Brussels");
    const stop = dayStart("2026-03-30", "Europe/Brussels");
    expect((stop - start) / H).toBe(23);
  });

  it("steps from one calendar day to the next", () => {
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
  });
});
