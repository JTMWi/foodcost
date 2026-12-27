import { describe, expect, it } from "vitest";
import { cellOf, daysIn, freeGrid, MAX_FREE_DAYS, type FreeData } from "../src/free.ts";
import type { Shift } from "../src/roster.ts";

/* Who is free: one person on one day, worked out by hand from days off, what people said and the shifts planned. */
const shift = (patch: Partial<Shift>): Shift =>
  ({
    id: "s",
    siteId: "s1",
    positionId: null,
    staffId: "p1",
    day: "2027-01-05",
    startMin: 540,
    endMin: 720,
    state: "same",
    ...patch,
  }) as Shift;
const mark = (patch: object) => ({
  staffId: "p1",
  day: "2027-01-05",
  kind: "unavailable" as const,
  startMin: null,
  endMin: null,
  note: null,
  ...patch,
});
const off = (patch: object) => ({
  id: "t",
  staffId: "p1",
  from: "2027-01-04",
  to: "2027-01-06",
  note: null,
  status: "approved" as const,
  answer: null,
  ...patch,
});
const none: FreeData = { marks: [], timeOff: [], shifts: [] };

describe("cellOf", () => {
  it("is free when nothing is said or planned", () => {
    expect(cellOf("p1", "2027-01-05", none)).toEqual({ status: "free", times: [] });
  });
  it("is off on every day of approved time off, but only asked time off is not off", () => {
    const data = { ...none, timeOff: [off({})] };
    expect(cellOf("p1", "2027-01-04", data).status).toBe("off");
    expect(cellOf("p1", "2027-01-06", data).status).toBe("off");
    expect(cellOf("p1", "2027-01-07", data).status).toBe("free");
    expect(cellOf("p1", "2027-01-05", { ...none, timeOff: [off({ status: "asked" })] }).status).toBe("asked");
    expect(cellOf("p1", "2027-01-05", { ...none, timeOff: [off({ status: "refused" })] }).status).toBe("free");
    expect(cellOf("p2", "2027-01-05", data).status).toBe("free");
  });
  it("says can't work all day, or the hours when it is only part of the day", () => {
    expect(cellOf("p1", "2027-01-05", { ...none, marks: [mark({})] }).status).toBe("cant");
    expect(cellOf("p1", "2027-01-05", { ...none, marks: [mark({ startMin: 540, endMin: 720 })] })).toEqual({
      status: "part",
      times: ["09:00–12:00"],
    });
  });
  it("shows a planned shift, not one that was taken off", () => {
    expect(cellOf("p1", "2027-01-05", { ...none, shifts: [shift({})] })).toEqual({ status: "shift", times: ["09:00–12:00"] });
    expect(cellOf("p1", "2027-01-05", { ...none, shifts: [shift({ state: "removed" })] }).status).toBe("free");
  });
  it("counts would-like-to-work as free, and away before a shift", () => {
    expect(cellOf("p1", "2027-01-05", { ...none, marks: [mark({ kind: "available" })] }).status).toBe("wants");
    expect(cellOf("p1", "2027-01-05", { ...none, timeOff: [off({})], shifts: [shift({})] }).status).toBe("off");
  });
});

describe("freeGrid", () => {
  it("counts the free days per person", () => {
    const days = daysIn("2027-01-04", "2027-01-06");
    const rows = freeGrid(["p1", "p2"], days, { ...none, timeOff: [off({ to: "2027-01-04" })], shifts: [shift({ staffId: "p2" })] });
    expect(rows.map((r) => [r.staffId, r.free])).toEqual([
      ["p1", 2],
      ["p2", 2],
    ]);
  });
  it("stops after the longest range", () => {
    expect(daysIn("2027-01-01", "2028-12-31")).toHaveLength(MAX_FREE_DAYS);
  });
});
