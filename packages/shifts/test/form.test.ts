import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShifts, listShifts, occurrences, publishChecked, readTold, repeatOf, updateShift, weekdaysOf } from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* What the new shift form sends: several people, weekdays, flags, publishing on save. 4 January 2027 is a Monday. */
describe("the weekdays and months of a repeat", () => {
  it("reads weekdays and refuses nonsense", () => {
    expect(weekdaysOf(undefined)).toEqual([]);
    expect(weekdaysOf([4, 0, 4])).toEqual([0, 4]);
    expect(() => weekdaysOf([7])).toThrow("Choose weekdays from Monday to Sunday.");
    expect(() => weekdaysOf("mon")).toThrow("Choose weekdays from Monday to Sunday.");
  });
  it("repeats every 2 months and refuses 3", () => {
    const r = repeatOf({ every: "month", interval: 2, count: 3 }, "2027-01-15");
    expect(occurrences(r)).toEqual(["2027-01-15", "2027-03-15", "2027-05-15"]);
    expect(() => repeatOf({ every: "month", interval: 3, count: 3 }, "2027-01-15")).toThrow(
      "A month repeat is every month or every 2 months.",
    );
  });
});

for (const target of TARGETS) {
  describe(`the new shift form on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const base = { siteId: "main-a", day: "2027-01-04", start: "10:00", end: "16:00" };

    it("makes one shift for each person chosen, and an open one for nobody", async () => {
      await inA(async (s) => {
        const made = await addShifts(s, ctx(), { ...base, staffIds: ["ann-a", "bob-a"] }, NOW);
        expect(made.made).toBe(2);
        expect(made.shifts.map((v) => v.staffId).sort()).toEqual(["ann-a", "bob-a"]);
        const open = await addShifts(s, ctx(), { ...base, day: "2027-01-05", staffIds: [] }, NOW);
        expect(open.shifts.map((v) => v.staffId)).toEqual([null]);
        // The same person twice makes one shift.
        const twice = await addShifts(s, ctx(), { ...base, day: "2027-01-06", staffIds: ["cy-a", "cy-a"] }, NOW);
        expect(twice.made).toBe(1);
      });
    });

    it("names the person who is busy", async () => {
      await inA(async (s) => {
        const before = (await listShifts(s, { from: "2027-01-01", to: "2027-12-31" })).length;
        await expect(addShifts(s, ctx(), { ...base, siteId: "bar-a", staffIds: ["cy-a", "ann-a"] }, NOW)).rejects.toThrow(
          /Ann already works on 2027-01-04/,
        );
        // The route runs it in one transaction, which rolls back what came before the refusal.
        const after = (await listShifts(s, { from: "2027-01-01", to: "2027-12-31" })).length;
        expect(after - before).toBeLessThanOrEqual(1);
      });
    });

    it("repeats on the weekdays chosen, starting at the first such day", async () => {
      await inA(async (s) => {
        // Wednesday 2027-02-03; Monday and Friday repeat every 2 weeks until the end of the month.
        const made = await addShifts(
          s,
          ctx(),
          {
            siteId: "main-a",
            day: "2027-02-03",
            start: "09:00",
            end: "12:00",
            staffIds: ["bob-a"],
            repeat: { every: "week", interval: 2, until: "2027-03-01", weekdays: [0, 4] },
          },
          NOW,
        );
        const days = (await listShifts(s, { from: "2027-02-01", to: "2027-03-31", siteId: "main-a" }))
          .filter((v) => v.start === "09:00")
          .map((v) => v.day);
        // Fridays: 02-05, 02-19; Mondays: 02-08, 02-22, 03-08 is past the end.
        expect(days).toEqual(["2027-02-05", "2027-02-08", "2027-02-19", "2027-02-22"]);
        expect(made.made).toBe(4);
        expect(new Set(made.shifts.map((v) => v.seriesId)).size).toBe(2);
      });
    });

    it("refuses weekdays on a repeat that is not weekly", async () => {
      await inA(async (s) => {
        await expect(
          addShifts(s, ctx(), { ...base, day: "2027-04-05", staffIds: [], repeat: { every: "month", count: 2, weekdays: [1] } }, NOW),
        ).rejects.toThrow("Weekdays can only be chosen when the shift repeats every week.");
      });
    });

    it("keeps the hidden end and the availability, and changes them like any other term", async () => {
      await inA(async (s) => {
        const { shifts } = await addShifts(s, ctx(), { ...base, day: "2027-05-03", staffIds: [], hideEnd: true, available: false }, NOW);
        expect(shifts[0]).toMatchObject({ hideEnd: true, available: false, state: "never" });
        const id = shifts[0]!.id;
        const { shift } = await updateShift(s, ctx(), id, { hideEnd: false });
        expect(shift).toMatchObject({ hideEnd: false, available: false });
        await expect(updateShift(s, ctx(), id, { hideEnd: "maybe" })).rejects.toThrow("Choose yes or no.");
      });
    });

    it("reads what was told before the two flags existed", () => {
      const old = JSON.stringify({
        siteId: "main-a",
        positionId: null,
        staffId: null,
        day: "2027-01-04",
        startMin: 600,
        endMin: 960,
        breakMin: 0,
        note: null,
      });
      expect(readTold(old)).toMatchObject({ hideEnd: false, available: true });
    });

    it("publishes only the shifts named, and only they are blocked or told", async () => {
      await inA(async (s) => {
        const mine = await addShifts(
          s,
          ctx(),
          { siteId: "main-a", day: "2027-06-07", start: "10:00", end: "14:00", staffIds: ["ann-a"] },
          NOW,
        );
        const other = await addShifts(
          s,
          ctx(),
          { siteId: "main-a", day: "2027-06-08", start: "10:00", end: "14:00", staffIds: ["ann-a"] },
          NOW,
        );
        const told = await publishChecked(
          s,
          { siteId: "main-a", from: "2027-06-07", to: "2027-06-08", only: mine.ids },
          { userId: "u1", country: "BE", today: "2027-06-01" },
          NOW,
        );
        expect(told).toMatchObject({ new: 1, changed: 0, removed: 0 });
        const all = await listShifts(s, { from: "2027-06-07", to: "2027-06-08" });
        expect(all.map((v) => [v.id === mine.ids[0] ? "mine" : "other", v.state])).toEqual([
          ["mine", "same"],
          ["other", "never"],
        ]);
        expect(other.ids).toHaveLength(1);
      });
    });
  });
}
