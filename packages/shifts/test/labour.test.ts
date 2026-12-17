import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  approveWeek,
  labourCsv,
  labourReport,
  clockAction,
  momentOf,
  publish,
  setWeekSales,
  shareOf,
  budgetStatus,
  getMarkups,
  getSiteBudget,
  setSiteBudget,
  labourCost,
  setMarkups,
  weekLabour,
  type PricedContract,
} from "../src/index.ts";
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

describe("labour as a share of sales", () => {
  it("is a percent with one decimal, and nothing without sales or an amount", () => {
    expect(shareOf(21600, 90000)).toBe(24);
    expect(shareOf(20250, 90000)).toBe(22.5);
    expect(shareOf(null, 90000)).toBeNull();
    expect(shareOf(100, null)).toBeNull();
    expect(shareOf(100, 0)).toBeNull();
  });
});

describe("the weekly limits of a site", () => {
  it("counts position and contract hours, and marks what is over, never what is just reached", () => {
    const withPos = week.map((r, i) => ({ ...r, position_id: i < 2 ? "cook" : i === 4 ? "server" : null }));
    const w = labourCost("2027-01-04", withPos, contracts, markups, true);
    // Cook: Ann 7.5 h + Bob 4 h; server: the open shift of 3 h.
    expect(w.positionMinutes).toEqual({ cook: 690, server: 180 });
    expect(w.kindMinutes).toEqual({ OTH: 450 + 240, STU: 240, FLX: 120 });
    const s = budgetStatus(w, { hours: 20.5, cents: 31218, positions: { cook: 11.5, server: 2 }, kinds: { STU: 3, OTH: 20 } })!;
    expect(s.hours).toEqual({ limitMinutes: 1230, usedMinutes: 1230, over: false });
    expect(s.money).toEqual({ limitCents: 31218, usedCents: 31218, over: false });
    expect(s.positions).toEqual([
      { id: "cook", limitMinutes: 690, usedMinutes: 690, over: false },
      { id: "server", limitMinutes: 120, usedMinutes: 180, over: true },
    ]);
    expect(s.kinds.map((k) => [k.kind, k.over])).toEqual([
      ["STU", true],
      ["OTH", false],
    ]);
  });

  it("says nothing without limits, and no money status when the amount is left out", () => {
    const w = labourCost("2027-01-04", [row("2027-01-04", "ann", 600, 1080)], contracts, markups, false);
    expect(budgetStatus(w, { hours: null, cents: null, positions: {}, kinds: {} })).toBeNull();
    expect(budgetStatus(w, { hours: null, cents: 100, positions: {}, kinds: {} })!.money).toEqual({
      limitCents: 100,
      usedCents: null,
      over: null,
    });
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

    it("keeps the limits per site, all together, refuses nonsense and drops an empty one", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await getSiteBudget(s, "main-a")).toEqual({ hours: null, cents: null, positions: {}, kinds: {} });
        const saved = await setSiteBudget(
          s,
          "main-a",
          { hours: 40.04, cents: 250000, positions: { "cook-a": 16, "server-a": "" }, kinds: { STU: 8 } },
          NOW,
        );
        expect(saved).toEqual({ hours: 40, cents: 250000, positions: { "cook-a": 16 }, kinds: { STU: 8 } });
        expect(await getSiteBudget(s, "bar-a")).toEqual({ hours: null, cents: null, positions: {}, kinds: {} });
        await addShift(
          s,
          ctx(),
          { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: "2027-01-08", start: "10:00", end: "14:00" },
          NOW,
        );
        const w = await weekLabour(s, "2027-01-08", { siteId: "main-a", showSmall: true });
        expect(w.budget?.positions).toEqual([{ id: "cook-a", limitMinutes: 960, usedMinutes: 240, over: false }]);
        await expect(setSiteBudget(s, "nope", {})).rejects.toThrow(/site/);
        await expect(setSiteBudget(s, "main-a", { hours: -1 })).rejects.toThrow(/Hours/);
        await expect(setSiteBudget(s, "main-a", { cents: 10.5 })).rejects.toThrow(/cents/);
        await expect(setSiteBudget(s, "main-a", { positions: { "cook-b": 5 } })).rejects.toThrow(/positions/);
        await expect(setSiteBudget(s, "main-a", { kinds: { XYZ: 5 } })).rejects.toThrow(/kinds/);
        await setSiteBudget(s, "main-a", {}, NOW);
        expect(await getSiteBudget(s, "main-a")).toEqual({ hours: null, cents: null, positions: {}, kinds: {} });
      });
      await withCompany(db, "b", async (s) => {
        expect(await getSiteBudget(s, "main-a")).toEqual({ hours: null, cents: null, positions: {}, kinds: {} });
      });
    });

    it("sets the share of sales: planned from the roster, worked only from an approved timesheet", async () => {
      // Week of 11 January: Ann (20.00, +35 %) is told 09:00-17:00 at main = 8 h = 21600 planned; she works 09:00-16:30 = 7.5 h = 20250.
      const at = (hhmm: string) => momentOf("2027-01-11", Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), "Europe/Brussels");
      const clock = (s: Parameters<typeof setWeekSales>[0], action: "in" | "out", hhmm: string) =>
        clockAction(s, { staffId: "ann-a", source: "phone", userId: null, action }, at(hhmm));
      await withCompany(db, "a", async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-11", start: "09:00", end: "17:00" }, NOW);
        await publish(s, { siteId: "main-a", from: "2027-01-11", to: "2027-01-17" }, { userId: "u1" }, NOW);
        const none = await weekLabour(s, "2027-01-13", { siteId: "main-a", showSmall: true });
        expect(none.sales).toMatchObject({ cents: null, plannedPercent: null });
        expect(await setWeekSales(s, "main-a", "2027-01-14", 90000, NOW)).toBe(90000);
        let w = await weekLabour(s, "2027-01-13", { siteId: "main-a", showSmall: true });
        expect(w.cents).toBe(21600);
        expect(w.sales).toEqual({
          cents: 90000,
          source: "typed",
          plannedPercent: 24,
          worked: { cents: null, minutes: 0, approved: 0, percent: null },
        });
        await clock(s, "in", "09:00");
        await clock(s, "out", "16:30");
        // Worked but not approved: still nothing.
        w = await weekLabour(s, "2027-01-13", { siteId: "main-a", showSmall: true });
        expect(w.sales.worked.approved).toBe(0);
        await approveWeek(
          s,
          { staffId: "ann-a", week: "2027-01-11", userId: "m1", own: false, mayApproveOwn: false },
          { now: Date.UTC(2027, 0, 30, 12) },
        );
        w = await weekLabour(s, "2027-01-13", { siteId: "main-a", showSmall: true });
        expect(w.sales.worked).toEqual({ cents: 20250, minutes: 450, approved: 1, percent: 22.5 });
        // Another site and another week have their own figure; an empty figure takes it away; nonsense is refused.
        expect((await weekLabour(s, "2027-01-13", { siteId: "bar-a", showSmall: true })).sales.cents).toBeNull();
        expect((await weekLabour(s, "2027-01-06", { siteId: "main-a", showSmall: true })).sales.cents).toBeNull();
        await expect(setWeekSales(s, "main-a", "2027-01-13", -5)).rejects.toThrow(/whole cents/);
        await expect(setWeekSales(s, "nope", "2027-01-13", 5)).rejects.toThrow(/site/);
        expect(await setWeekSales(s, "main-a", "2027-01-11", "", NOW)).toBeNull();
        expect((await weekLabour(s, "2027-01-13", { siteId: "main-a", showSmall: true })).sales.cents).toBeNull();
      });
    });

    it("uses what the own till closed when nothing was typed, refunds off and training left out, and writes the weeks as CSV", async () => {
      // Week of 18 January at main: sales 50000 + 40000, a refund of 5000, a training ticket that does not count: 85000.
      const sale = (id: string, kind: string, cents: number, training = 0, date = "2027-01-19") => ({
        id,
        site_id: "main-a",
        device_id: null,
        device_seq: null,
        user_id: null,
        type: "till.sale",
        business_date: date,
        training,
        payload: JSON.stringify({ kind, lines: [{ totalCents: cents, vatCode: "6" }] }),
        at: NOW,
        recorded_at: NOW,
      });
      await withCompany(db, "a", async (s) => {
        for (const e of [
          sale("t1", "sale", 50000),
          sale("t2", "sale", 40000, 0, "2027-01-24"),
          sale("t3", "refund", 5000),
          sale("t4", "sale", 99999, 1),
        ])
          await s.insertInto("events", e).execute();
        // Not this week.
        await s.insertInto("events", sale("t5", "sale", 12345, 0, "2027-01-25")).execute();
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-19", start: "09:00", end: "17:00" }, NOW);
        const w = await weekLabour(s, "2027-01-20", { siteId: "main-a", showSmall: true });
        // 8 h at 20.00 with 35 % = 21600 of 85000 is 25.4 %.
        expect(w.sales).toMatchObject({ cents: 85000, source: "till", plannedPercent: 25.4 });
        // A typed figure wins.
        await setWeekSales(s, "main-a", "2027-01-18", 100000, NOW);
        expect((await weekLabour(s, "2027-01-20", { siteId: "main-a", showSmall: true })).sales).toMatchObject({
          cents: 100000,
          source: "typed",
          plannedPercent: 21.6,
        });
        await setWeekSales(s, "main-a", "2027-01-11", 90000, NOW);
        const lines = await labourReport(s, { from: "2027-01-11", to: "2027-01-20", showSmall: true, siteId: "main-a" });
        expect(lines.map((l) => [l.week, l.plannedCents, l.workedCents, l.salesCents, l.plannedPercent, l.workedPercent])).toEqual([
          ["2027-01-11", 21600, 20250, 90000, 24, 22.5],
          ["2027-01-18", 21600, null, 100000, 21.6, null],
        ]);
        const csv = await labourCsv(s, { from: "2027-01-11", to: "2027-01-20", showSmall: true, siteId: "main-a" });
        expect(csv.replace("\ufeff", "").split("\r\n").slice(0, 3)).toEqual([
          "Week from,Site,Planned (hours),Planned wages,Worked (hours, approved timesheets),Worked wages,Sales (VAT included),Planned wages (% of sales),Worked wages (% of sales)".replace(
            "Worked (hours, approved timesheets)",
            '"Worked (hours, approved timesheets)"',
          ),
          "2027-01-11,main,8.00,216.00,7.50,202.50,900.00,24.0,22.5",
          "2027-01-18,main,8.00,216.00,0.00,,1000.00,21.6,",
        ]);
      });
    });
  });
}
