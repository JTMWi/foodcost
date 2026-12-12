import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConflictError, InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addDocument,
  addShift,
  checksOff,
  clearOverride,
  counters,
  findingsFor,
  markFiled,
  overridesBetween,
  overrideShift,
  publishChecked,
  readOverride,
  setChecksOff,
  setStudentYear,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

describe("what is kept about a shift that was let through", () => {
  it("reads it back, and nothing from text that is not one", () => {
    expect(readOverride(JSON.stringify({ reason: "agreed", by: "u1", at: 5, checks: ["flexi_ok"] }))).toEqual({
      reason: "agreed",
      by: "u1",
      at: 5,
      checks: ["flexi_ok"],
    });
    for (const bad of [null, "", "{", "{}", '{"reason":1,"checks":[]}', '{"reason":"x","checks":"all"}'])
      expect(readOverride(bad), String(bad)).toBeNull();
  });
});

/* 4 January 2027 is a Monday; today is Saturday 2 January. Ann is a student without papers, Bob an extra, Cy has 20 hours a week. */
for (const target of TARGETS) {
  describe(`checks on the roster on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      const w = await world(target);
      ({ db, close } = w);
      await contract(w.admin, { id: "c-ann", staff: "ann-a", type: "STU", from: "2026-09-01" });
      await contract(w.admin, { id: "c-bob", staff: "bob-a", type: "EXT", from: "2026-01-01" });
      await contract(w.admin, { id: "c-cy", staff: "cy-a", type: "OTH", from: "2020-01-01", weekly: 1200 });
    }, 60_000);
    afterAll(async () => close());
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const week = { from: "2027-01-04", to: "2027-01-10" };
    const be = { country: "BE", today: "2027-01-02" };
    let ann = "";
    let bob = "";

    it("finds what is wrong with the working roster, drafts included", async () => {
      await a(async (s) => {
        const add = async (siteId: string, staffId: string, day: string, start: string, end: string, breakMinutes = 0) =>
          (await addShift(s, ctx(), { siteId, staffId, day, start, end, breakMinutes }, NOW)).shift.id;
        ann = await add("main-a", "ann-a", "2027-01-05", "10:00", "14:00");
        bob = await add("bar-a", "bob-a", "2027-01-05", "18:00", "22:00");
        await add("bar-a", "bob-a", "2027-01-07", "18:00", "22:00");
        for (const day of ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07"]) await add("main-a", "cy-a", day, "09:00", "17:00", 30);
        const all = await findingsFor(s, { ...be, ...week });
        expect(all.checked).toBe(true);
        expect(all.findings.filter((f) => f.shiftId === ann).map((f) => [f.check, f.level, f.overridden])).toEqual([
          ["student_contract", "block", false],
          ["dimona_unfiled", "warn", false],
          ["student_enrolment", "warn", false],
        ]);
        expect(all.findings.filter((f) => f.staffId === "bob-a").map((f) => f.check)).toEqual(["dimona_unfiled", "dimona_unfiled"]);
        expect(all.findings.filter((f) => f.staffId === "cy-a")).toEqual([]);
        expect(all.blocked).toBe(1);
        // One site, and days without the shift.
        expect((await findingsFor(s, { ...be, ...week, siteId: "bar-a" })).blocked).toBe(0);
        expect((await findingsFor(s, { ...be, from: "2027-01-06", to: "2027-01-10" })).blocked).toBe(0);
      });
    });

    it("checks nothing for a country without a rule set, and publishes there as before", async () => {
      await withCompany(db, "b", async (s) => {
        await addShift(s, ctx(), { siteId: "main-b", staffId: "ann-b", day: "2027-01-05", start: "10:00", end: "14:00" }, NOW);
        expect(await findingsFor(s, { country: "NL", today: "2027-01-02", ...week })).toEqual({ checked: false, findings: [], blocked: 0 });
        expect(await counters(s, { country: "NL", year: 2027 })).toBeNull();
        expect(
          (await publishChecked(s, { siteId: "main-b", ...week }, { userId: "u1", country: "NL", today: "2027-01-02" }, NOW)).new,
        ).toBe(1);
      });
    });

    it("stops a publish while a block stands, and only at the site it is at", async () => {
      await a(async (s) => {
        const refused = await publishChecked(s, { siteId: "main-a", ...week }, { userId: "u1", ...be }, NOW).catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(ConflictError);
        expect((refused as Error).message).toContain("1 shift is blocked");
        expect((await s.selectFrom("events").select("id").where("type", "=", "roster.published").execute()).length).toBe(0);
        expect((await publishChecked(s, { siteId: "bar-a", ...week }, { userId: "u1", ...be }, NOW)).new).toBe(2);
        await expect(publishChecked(s, { ...week }, { userId: "u1", ...be }, NOW)).rejects.toBeInstanceOf(InputError);
      });
    });

    it("lets a blocked shift through with a reason that is kept, and then publishes", async () => {
      await a(async (s) => {
        await expect(overrideShift(s, { shiftId: ann, reason: "ok", ...be, userId: "u1" })).rejects.toMatchObject({ field: "reason" });
        await expect(overrideShift(s, { shiftId: bob, reason: "Because I say so", ...be, userId: "u1" })).rejects.toMatchObject({
          field: "shiftId",
        });
        await expect(overrideShift(s, { shiftId: "nothing", reason: "Because I say so", ...be, userId: "u1" })).rejects.toMatchObject({
          field: "shiftId",
        });
        const kept = await overrideShift(
          s,
          { shiftId: ann, reason: "  Contract is signed, the scan follows on Monday ", ...be, userId: "u1" },
          77,
        );
        expect(kept).toEqual({ reason: "Contract is signed, the scan follows on Monday", by: "u1", at: 77, checks: ["student_contract"] });
        expect(await overridesBetween(s, week.from, week.to)).toEqual([{ shiftId: ann, ...kept }]);
        const event = await s
          .selectFrom("events")
          .select(["site_id", "user_id", "business_date", "payload"])
          .where("type", "=", "roster.override")
          .executeTakeFirstOrThrow();
        expect({ ...event, payload: JSON.parse(event.payload) as unknown }).toEqual({
          site_id: "main-a",
          user_id: "u1",
          business_date: "2027-01-05",
          payload: { shiftId: ann, ...kept },
        });
        const after = await findingsFor(s, { ...be, ...week, siteId: "main-a" });
        expect(after.blocked).toBe(0);
        expect(after.findings.filter((f) => f.check === "student_contract").map((f) => f.overridden)).toEqual([true]);

        await clearOverride(s, ann);
        expect((await findingsFor(s, { ...be, ...week, siteId: "main-a" })).blocked).toBe(1);
        await overrideShift(s, { shiftId: ann, reason: "Contract is signed", ...be, userId: "u1" }, 78);
        expect((await publishChecked(s, { siteId: "main-a", ...week }, { userId: "u1", ...be }, NOW)).new).toBe(5);
      });
    });

    it("lets a business switch a check off: it no longer blocks or warns, until it is switched on again", async () => {
      await withCompany(db, "b", async (s) => {
        const w = await s.selectFrom("staff").select("id").where("id", "=", "bob-b").executeTakeFirstOrThrow();
        expect(w.id).toBe("bob-b");
        expect(await checksOff(s)).toEqual([]);
        await expect(setChecksOff(s, ["made_up"])).rejects.toMatchObject({ field: "off" });
        await expect(setChecksOff(s, "student_contract")).rejects.toMatchObject({ field: "off" });
      });
      await a(async (s) => {
        await clearOverride(s, ann);
        expect((await findingsFor(s, { ...be, ...week })).blocked).toBe(1);
        expect(await setChecksOff(s, ["student_contract", "dimona_unfiled", "student_contract"], 9)).toEqual([
          "dimona_unfiled",
          "student_contract",
        ]);
        expect(await checksOff(s)).toEqual(["dimona_unfiled", "student_contract"]);
        const now = await findingsFor(s, { ...be, ...week });
        expect([now.blocked, now.findings.map((f) => f.check)]).toEqual([0, ["student_enrolment"]]);
        expect(await setChecksOff(s, [], 10)).toEqual([]);
        expect((await findingsFor(s, { ...be, ...week })).blocked).toBe(1);
      });
      // Another business keeps its own choice.
      await withCompany(db, "b", async (other) => expect(await checksOff(other)).toEqual([]));
    });

    it("stops warning about the Dimona once the line is marked, and about papers once they are on record", async () => {
      await a(async (s) => {
        await markFiled(s, { key: "quarter:c-ann:2027-Q1", from: week.from, to: week.to, userId: "u1" });
        await addDocument(s, ctx(), "ann-a", { kind: "student_contract", from: "2027-01-01", to: "2027-06-30" });
        await addDocument(s, ctx(), "ann-a", { kind: "enrolment", from: "2026-09-01", to: "2027-08-31" });
        expect((await findingsFor(s, { ...be, ...week, siteId: "main-a" })).findings).toEqual([]);
      });
    });

    it("counts where everyone stands in the year", async () => {
      await a(async (s) => {
        await setStudentYear(s, ctx(), "ann-a", { year: 2027, hoursElsewhere: 100 });
        expect(await counters(s, { country: "BE", year: 2027 })).toEqual({
          year: 2027,
          // 4 hours planned here, 100 typed over from Student@work.
          students: [{ staffId: "ann-a", name: "Ann", planned: 4, elsewhere: 100, total: 104, limit: 650, ordinary: false }],
          extras: [{ staffId: "bob-a", name: "Bob", days: 2, limit: 50 }],
          extraDays: { days: 2, limit: 200 },
          // 4 days of 7 h 30 is 30 hours against 20: 600 minutes; the ceiling is 360 hours.
          overtime: [{ staffId: "cy-a", name: "Cy", minutes: 600, limitMinutes: 21600 }],
        });
        expect(await counters(s, { country: "BE", year: 2026 })).toMatchObject({
          students: [],
          extras: [],
          extraDays: { days: 0 },
          overtime: [],
        });
        // A registered till at every open site raises the ceiling to 450 hours.
        await s.updateTable("sites").set({ has_registered_till: 1 }).where("archived_at", "is", null).execute();
        expect((await counters(s, { country: "BE", year: 2027 }))!.overtime[0]!.limitMinutes).toBe(27000);
      });
    });
  });
}
