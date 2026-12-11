import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  askTimeOff,
  decideTimeOff,
  listShifts,
  listTimeOff,
  placeWeek,
  publish,
  removeShift,
  restoreShift,
  updateShift,
  withdrawTimeOff,
} from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* Time off: asked, answered, and what an approval stops. 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`time off on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    let asked = "";
    let annShift = "";
    let removed = "";

    it("keeps a request as asked until someone answers", async () => {
      await withCompany(db, "a", async (s) => {
        annShift = (await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-12", start: "09:00", end: "13:00" }, NOW))
          .shift.id;
        removed = (await addShift(s, ctx(), { siteId: "bar-a", staffId: "ann-a", day: "2027-01-13", start: "09:00", end: "13:00" }, NOW))
          .shift.id;
        // Published first: a shift staff were told about stays as "taken off" and can be put back.
        await publish(s, { siteId: "bar-a", from: "2027-01-11", to: "2027-01-17" }, { userId: "u1" }, NOW);
        await removeShift(s, ctx(), removed);
        const r = await askTimeOff(s, ctx(), "ann-a", { from: "2027-01-11", to: "2027-01-13", note: " wedding " }, { now: NOW });
        asked = r.id;
        expect(r).toEqual({
          id: asked,
          staffId: "ann-a",
          from: "2027-01-11",
          to: "2027-01-13",
          note: "wedding",
          status: "asked",
          answer: null,
          decidedAt: null,
          createdAt: NOW,
        });
        // One day when no last day is given.
        expect(await askTimeOff(s, ctx(), "bob-a", { from: "2027-01-20" }, { now: NOW })).toMatchObject({
          from: "2027-01-20",
          to: "2027-01-20",
        });
        // Asked for is not a block yet.
        const more = await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-11", start: "18:00", end: "22:00" }, NOW);
        await removeShift(s, ctx(), more.shift.id);
      });
      await withCompany(db, "b", async (s) => expect(await listTimeOff(s)).toEqual([]));
    });

    it("lists by person and by days, soonest first", async () => {
      await withCompany(db, "a", async (s) => {
        expect((await listTimeOff(s)).map((r) => [r.staffId, r.from])).toEqual([
          ["ann-a", "2027-01-11"],
          ["bob-a", "2027-01-20"],
        ]);
        expect((await listTimeOff(s, { staffId: "bob-a" })).length).toBe(1);
        // 14 to 19 January touches neither request; 13 to 20 touches both.
        expect(await listTimeOff(s, { from: "2027-01-14", to: "2027-01-19" })).toEqual([]);
        expect((await listTimeOff(s, { from: "2027-01-13", to: "2027-01-20" })).length).toBe(2);
      });
    });

    it("says what is wrong with a request", async () => {
      const bad = async (staffId: string, input: Record<string, unknown>) =>
        withCompany(db, "a", (s) => askTimeOff(s, ctx(), staffId, input, { now: NOW })).then(
          () => "saved",
          (e: { field?: string }) => e.field,
        );
      expect(await bad("gone-a", { from: "2027-02-01" })).toBe("staffId");
      expect(await bad("cy-a", {})).toBe("from");
      expect(await bad("cy-a", { from: "2027-02-02", to: "2027-02-01" })).toBe("to");
      expect(await bad("cy-a", { from: "2027-02-01", to: "2028-02-02" })).toBe("to");
      expect(await bad("cy-a", { from: "2027-02-01", note: "x".repeat(301) })).toBe("note");
      // Ann already asked for 11 to 13 January.
      expect(await bad("ann-a", { from: "2027-01-13", to: "2027-01-15" })).toBe("from");
    });

    it("approves with a count of the shifts still planned in those days", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(decideTimeOff(s, ctx(), asked, {}, NOW)).rejects.toThrow("approve or refuse");
        const { request, planned } = await decideTimeOff(s, ctx(), asked, { approve: true, answer: "Enjoy" }, NOW + 5);
        // Ann's shift on the 12th counts; the one taken off on the 13th doesn't.
        expect(planned).toBe(1);
        expect(request).toMatchObject({ status: "approved", answer: "Enjoy", decidedAt: NOW + 5 });
        const row = await s.selectFrom("time_off").select("decided_by").where("id", "=", asked).executeTakeFirstOrThrow();
        expect(row.decided_by).toBe("u1");
      });
    });

    it("refuses to plan the person on approved days, on every way in", async () => {
      await withCompany(db, "a", async (s) => {
        const message = "Ann has approved time off from 2027-01-11 to 2027-01-13. Choose someone else or another day.";
        await expect(
          addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-11", start: "09:00", end: "12:00" }, NOW),
        ).rejects.toThrow(message);
        // A repeat that runs into those days is refused whole.
        await expect(
          addShift(
            s,
            ctx(),
            { siteId: "main-a", staffId: "ann-a", day: "2027-01-09", start: "09:00", end: "12:00", repeat: { every: "day", count: 3 } },
            NOW,
          ),
        ).rejects.toThrow(message);
        const bob = (await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", day: "2027-01-13", start: "14:00", end: "18:00" }, NOW))
          .shift.id;
        await expect(updateShift(s, ctx(), bob, { staffId: "ann-a" })).rejects.toMatchObject({ field: "staffId" });
        await expect(restoreShift(s, ctx(), removed)).rejects.toThrow(message);
        // The day after is free again, and so is an open shift on those days.
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-14", start: "09:00", end: "12:00" }, NOW);
        await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-11", start: "09:00", end: "12:00" }, NOW);
        // The shift planned before the approval stays for the planner to deal with.
        expect((await listShifts(s, { from: "2027-01-12", to: "2027-01-12" })).map((x) => x.id)).toEqual([annShift]);
        await removeShift(s, ctx(), bob);
      });
    });

    it("makes an open shift of a copied one that falls on approved days", async () => {
      await withCompany(db, "a", async (s) => {
        // The week of 11 January at the bar is empty but for the shift taken off.
        const item = { position_id: null, start_min: 600, end_min: 840, break_min: 0, note: null };
        const done = await placeWeek(s, ctx(), "closed-a", "2027-01-11", [{ ...item, offset: 0, staff_id: "ann-a" }], NOW).catch(
          (e: { field?: string }) => e.field,
        );
        expect(done).toBe("siteId");
        await withdrawTimeOff(s, ctx(), (await listTimeOff(s, { staffId: "bob-a" }))[0]!.id);
        const placed = await placeWeek(
          s,
          ctx(),
          "bar-a",
          "2027-01-18",
          [
            { ...item, offset: 0, staff_id: "cy-a" },
            { ...item, offset: 1, staff_id: "bob-a" },
          ],
          NOW,
        );
        expect(placed).toEqual({ copied: 2, open: 0 });
        await askTimeOff(s, ctx(), "cy-a", { from: "2027-01-25", to: "2027-01-25" }, { approved: true, now: NOW });
        const next = await placeWeek(
          s,
          ctx(),
          "bar-a",
          "2027-01-25",
          [
            { ...item, offset: 0, staff_id: "cy-a" },
            { ...item, offset: 1, staff_id: "cy-a" },
          ],
          NOW,
        );
        // Monday the 25th is Cy's day off: that shift is open, Tuesday's is Cy's.
        expect(next).toEqual({ copied: 2, open: 1 });
        expect((await listShifts(s, { from: "2027-01-25", to: "2027-01-31", siteId: "bar-a" })).map((x) => [x.day, x.staffId])).toEqual([
          ["2027-01-25", null],
          ["2027-01-26", "cy-a"],
        ]);
      });
    });

    it("writes down time off a planner already agreed, and takes requests back", async () => {
      await withCompany(db, "a", async (s) => {
        const cy = (await listTimeOff(s, { staffId: "cy-a" }))[0]!;
        expect(cy).toMatchObject({ status: "approved", decidedAt: NOW });
        await expect(withdrawTimeOff(s, ctx(), cy.id, { staffId: "ann-a" })).rejects.toThrow("taken back");
        await withdrawTimeOff(s, ctx(), cy.id, { staffId: "cy-a" });
        await expect(withdrawTimeOff(s, ctx(), cy.id)).rejects.toThrow("taken back");
        // With the time off gone the day can be planned again.
        await addShift(s, ctx(), { siteId: "main-a", staffId: "cy-a", day: "2027-01-25", start: "18:00", end: "22:00" }, NOW);
      });
    });

    it("refuses with an answer, after which the days can be asked for again", async () => {
      await withCompany(db, "a", async (s) => {
        const r = await askTimeOff(s, ctx(), "bob-a", { from: "2027-03-01", to: "2027-03-05" }, { now: NOW });
        const { request, planned } = await decideTimeOff(s, ctx(), r.id, { approve: false, answer: "Too busy that week" }, NOW);
        expect(planned).toBe(0);
        expect(request).toMatchObject({ status: "refused", answer: "Too busy that week" });
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", day: "2027-03-02", start: "09:00", end: "12:00" }, NOW);
        expect(await askTimeOff(s, ctx(), "bob-a", { from: "2027-03-04" }, { now: NOW })).toMatchObject({ status: "asked" });
      });
    });
  });
}
