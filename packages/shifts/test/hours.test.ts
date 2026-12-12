import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, removeShift, weekHours } from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* Planned hours in a week against the contract. 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`hours in a week on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await world(target));
      const contract = (id: string, staff: string, from: string, to: string | null, weekly: number | null) =>
        admin.kysely
          .insertInto("employment_contracts")
          .values({
            id,
            company_id: "a",
            staff_id: staff,
            site_id: null,
            joint_committee: null,
            worker_type: "OTH",
            starts_on: from,
            ends_on: to,
            weekly_minutes: weekly,
            hourly_wage_cents: null,
            function_class: null,
            written: 1,
            flexi_agreement_signed_on: null,
            created_at: 1,
          })
          .execute();
      // Ann: 20 hours a week. Bob: 38 hours until Tuesday, 10 hours from Wednesday.
      await contract("c1", "ann-a", "2026-01-01", null, 1200);
      await contract("c2", "bob-a", "2026-01-01", "2027-01-05", 2280);
      await contract("c3", "bob-a", "2027-01-06", null, 600);
      // One that ended before the week doesn't count.
      await contract("c4", "cy-a", "2026-01-01", "2027-01-03", 900);
    }, 60_000);
    afterAll(async () => close());

    it("adds up each person's shifts of the week, at every site, without breaks", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await weekHours(s, "2027-01-06")).toEqual({ from: "2027-01-04", to: "2027-01-10", people: [] });
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-a", ...input }, NOW);
        // Ann: 4 h 30 + 7 h + 4 h = 15 h 30 = 930 minutes.
        await add({ staffId: "ann-a", day: "2027-01-04", start: "18:00", end: "23:00", breakMinutes: 30 });
        await add({ siteId: "bar-a", staffId: "ann-a", day: "2027-01-06", start: "09:00", end: "17:00", breakMinutes: 60 });
        // Sunday night into Monday counts for the week it starts in.
        await add({ staffId: "ann-a", day: "2027-01-10", start: "22:00", end: "02:00" });
        // Not this week, taken off, or nobody's.
        await add({ staffId: "ann-a", day: "2027-01-11", start: "09:00", end: "12:00" });
        await add({ staffId: "ann-a", day: "2027-01-03", start: "09:00", end: "12:00" });
        const off = await add({ staffId: "ann-a", day: "2027-01-07", start: "09:00", end: "12:00" });
        await removeShift(s, ctx(), off.shift.id);
        await add({ day: "2027-01-05", start: "09:00", end: "12:00" });
        // Bob: 10 hours. Cy: 2 hours.
        await add({ staffId: "bob-a", day: "2027-01-08", start: "08:00", end: "18:00" });
        await add({ staffId: "cy-a", day: "2027-01-09", start: "10:00", end: "12:00" });

        const week = await weekHours(s, "2027-01-06");
        expect(week).toEqual({
          from: "2027-01-04",
          to: "2027-01-10",
          people: [
            { staffId: "ann-a", minutes: 930, shifts: 3, contractMinutes: 1200, overMinutes: -270 },
            // The contract that started this week is the one that counts.
            { staffId: "bob-a", minutes: 600, shifts: 1, contractMinutes: 600, overMinutes: 0 },
            { staffId: "cy-a", minutes: 120, shifts: 1, contractMinutes: null, overMinutes: null },
          ],
        });
        // Someone who only reads the roster gets the planned hours and nothing of the contract.
        expect((await weekHours(s, "2027-01-06", { withContract: false })).people).toEqual([
          { staffId: "ann-a", minutes: 930, shifts: 3, contractMinutes: null, overMinutes: null },
          { staffId: "bob-a", minutes: 600, shifts: 1, contractMinutes: null, overMinutes: null },
          { staffId: "cy-a", minutes: 120, shifts: 1, contractMinutes: null, overMinutes: null },
        ]);
        // Any day of the week gives the same week.
        expect(await weekHours(s, "2027-01-04")).toEqual(week);
        expect(await weekHours(s, "2027-01-10")).toEqual(week);
        // The week before: Ann's 3 hours on Sunday; Bob's older contract would count there.
        expect((await weekHours(s, "2027-01-03")).people).toEqual([
          { staffId: "ann-a", minutes: 180, shifts: 1, contractMinutes: 1200, overMinutes: -1020 },
        ]);
      });
      expect((await withCompany(db, "b", (s) => weekHours(s, "2027-01-06"))).people).toEqual([]);
    });
  });
}
