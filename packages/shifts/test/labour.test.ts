import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, getMarkups, labourCost, setMarkups, weekLabour, type PricedContract } from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/*
 * What a week costs in wages, worked by hand. 4 January 2027 is a Monday.
 *   Ann (fixed, 20.00 an hour, mark-up 35 %): Monday 10:00-18:00 less 30 minutes = 7.5 h = 150.00, with mark-up 202.50.
 *   Bob (student, 15.00, mark-up 6 %): Tuesday 18:00-22:00 = 4 h = 60.00, with mark-up 63.60.
 *   Cy (flexi, 18.00, mark-up 28 %): Wednesday 12:00-14:00 = 2 h = 36.00, with mark-up 46.08.
 *   Dee has no wage written: Thursday 4 h, in the hours only. An open shift on Monday of 3 h is hours only too.
 */
const row = (day: string, staff: string | null, start: number, end: number, brk = 0, removed = 0) => ({
  day,
  staff_id: staff,
  start_min: start,
  end_min: end,
  break_min: brk,
  removed,
});
const contracts: PricedContract[] = [
  { staffId: "ann", workerType: "OTH", startsOn: "2026-01-01", endsOn: null, wageCents: 2000 },
  { staffId: "bob", workerType: "STU", startsOn: "2026-01-01", endsOn: null, wageCents: 1500 },
  { staffId: "cy", workerType: "FLX", startsOn: "2026-01-01", endsOn: null, wageCents: 1800 },
  { staffId: "dee", workerType: "OTH", startsOn: "2026-01-01", endsOn: null, wageCents: null },
];
const markups = { OTH: 35, STU: 6, FLX: 28 };
const week = [
  row("2027-01-04", "ann", 600, 1080, 30),
  row("2027-01-05", "bob", 1080, 1320),
  row("2027-01-06", "cy", 720, 840),
  row("2027-01-07", "dee", 600, 840),
  row("2027-01-04", null, 540, 720),
  row("2027-01-08", "ann", 600, 900, 0, 1),
];

describe("the cost of a week", () => {
  it("adds wage times paid hours with each kind's mark-up, and counts hours for the rest", () => {
    const w = labourCost("2027-01-04", week, contracts, markups, true);
    expect(w.cents).toBe(20250 + 6360 + 4608);
    expect(w.minutes).toBe(450 + 240 + 120 + 240 + 180);
    expect(w.openMinutes).toBe(180);
    expect(w.noWage).toBe(1);
    expect(w.paidPeople).toBe(3);
    expect(w.days.map((d) => [d.day, d.minutes, d.cents])).toEqual([
      ["2027-01-04", 450 + 180, 20250],
      ["2027-01-05", 240, 6360],
      ["2027-01-06", 120, 4608],
      ["2027-01-07", 240, null],
      ["2027-01-08", 0, null],
      ["2027-01-09", 0, null],
      ["2027-01-10", 0, null],
    ]);
  });

  it("is the gross wage when no mark-up was typed", () => {
    expect(labourCost("2027-01-04", week, contracts, {}, true).cents).toBe(15000 + 6000 + 3600);
  });

  it("uses the contract that runs on the day of the shift", () => {
    const changed: PricedContract[] = [
      { staffId: "ann", workerType: "OTH", startsOn: "2026-01-01", endsOn: "2027-01-04", wageCents: 2000 },
      { staffId: "ann", workerType: "OTH", startsOn: "2027-01-05", endsOn: null, wageCents: 3000 },
    ];
    const rows = [row("2027-01-04", "ann", 600, 660), row("2027-01-05", "ann", 600, 660)];
    expect(labourCost("2027-01-04", rows, changed, {}, true).cents).toBe(2000 + 3000);
  });

  it("shows no money for fewer than three paid people unless the reader may read contracts", () => {
    const two = week.filter((r) => r.staff_id !== "cy");
    const shut = labourCost("2027-01-04", two, contracts, markups, false);
    expect(shut.cents).toBeNull();
    expect(shut.hidden).toBe(true);
    expect(shut.minutes).toBe(450 + 240 + 240 + 180);
    expect(shut.days.every((d) => d.cents === null)).toBe(true);
    expect(labourCost("2027-01-04", two, contracts, markups, true).cents).toBe(20250 + 6360);
    // Three paid people: the week is shown, a day with one of them is not.
    const open = labourCost("2027-01-04", week, contracts, markups, false);
    expect(open.cents).toBe(31218);
    expect(open.days[0]!.cents).toBeNull();
  });

  it("says nothing in money when nobody has a wage", () => {
    const w = labourCost("2027-01-04", [row("2027-01-07", "dee", 600, 840)], contracts, markups, true);
    expect(w.cents).toBeNull();
    expect(w.hidden).toBe(false);
    expect(w.noWage).toBe(1);
  });
});

for (const target of TARGETS) {
  describe(`labour cost from the roster on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Awaited<ReturnType<typeof world>>["admin"];
      ({ db, admin, close } = await world(target));
      await contract(admin, { id: "c1", staff: "ann-a", type: "OTH", from: "2026-01-01", wage: 2000 });
      await contract(admin, { id: "c2", staff: "bob-a", type: "STU", from: "2026-01-01", wage: 1500 });
      await contract(admin, { id: "c3", staff: "cy-a", type: "FLX", from: "2026-01-01", wage: 1800 });
    }, 60_000);
    afterAll(async () => close());

    it("costs one site's week, keeps the mark-ups, and refuses nonsense", async () => {
      await withCompany(db, "a", async (s) => {
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-a", ...input }, NOW);
        await add({ staffId: "ann-a", day: "2027-01-04", start: "10:00", end: "18:00", breakMinutes: 30 });
        await add({ staffId: "bob-a", day: "2027-01-05", start: "18:00", end: "22:00" });
        await add({ staffId: "cy-a", day: "2027-01-06", start: "12:00", end: "14:00" });
        // Another site is another roster.
        await add({ siteId: "bar-a", staffId: "ann-a", day: "2027-01-07", start: "10:00", end: "12:00" });
        expect(await getMarkups(s)).toEqual({});
        expect((await weekLabour(s, "2027-01-06", { siteId: "main-a", showSmall: true })).cents).toBe(15000 + 6000 + 3600);
        expect(await setMarkups(s, { OTH: 35, STU: 6, FLX: 28, EXT: "" }, NOW)).toEqual({ OTH: 35, STU: 6, FLX: 28 });
        expect(await getMarkups(s)).toEqual({ OTH: 35, STU: 6, FLX: 28 });
        const w = await weekLabour(s, "2027-01-10", { siteId: "main-a", showSmall: false });
        expect([w.from, w.cents, w.minutes]).toEqual(["2027-01-04", 31218, 450 + 240 + 120]);
        await expect(setMarkups(s, { OTH: 500 })).rejects.toThrow(/percentage/);
        await expect(setMarkups(s, { XYZ: 5 })).rejects.toThrow(/Choose/);
      });
      // Another business sees none of it.
      await withCompany(db, "b", async (s) => {
        expect(await getMarkups(s)).toEqual({});
      });
    });
  });
}
