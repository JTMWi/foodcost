import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addDocument, addShift, lateChanges, markFiled, publish, reminders, removeShift, updateShift } from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/* Ann is a student, Bob an extra, Cy has a flexi-job in company a. In company b Ann has 20 hours on a changing roster. */
for (const target of TARGETS) {
  describe(`reminders on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      const w = await world(target);
      ({ db, close } = w);
      await contract(w.admin, { id: "c-ann", staff: "ann-a", type: "STU", from: "2026-09-01" });
      await contract(w.admin, { id: "c-bob", staff: "bob-a", type: "EXT", from: "2026-01-01" });
      await contract(w.admin, { id: "c-cy", staff: "cy-a", type: "FLX", from: "2026-01-01" });
      await contract(w.admin, {
        id: "c-ann-b",
        company: "b",
        staff: "ann-b",
        type: "OTH",
        from: "2020-01-01",
        weekly: 1200,
        variable: true,
      });
      await contract(w.admin, { id: "c-bob-b", company: "b", staff: "bob-b", type: "OTH", from: "2020-01-01", weekly: 1200 });
    }, 60_000);
    afterAll(async () => close());
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);

    it("is nothing for a country without rules", async () => {
      await a(async (s) => {
        expect(await reminders(s, { country: "NL", today: "2027-03-05" })).toBeNull();
        expect(await lateChanges(s, { country: "NL", from: "2027-01-01", to: "2027-12-31" })).toEqual([]);
      });
    });

    it("asks for the flexi-job OK of this quarter, and of the next from a month before it", async () => {
      await a(async (s) => {
        expect((await reminders(s, { country: "BE", today: "2027-02-01" }))!.flexiOk).toEqual([
          { staffId: "cy-a", name: "Cy", quarter: "2027-Q1" },
        ]);
        // 5 March: 1 April is within 31 days.
        expect((await reminders(s, { country: "BE", today: "2027-03-05" }))!.flexiOk.map((f) => f.quarter)).toEqual(["2027-Q1", "2027-Q2"]);
        await addDocument(s, ctx(), "cy-a", { kind: "flexi_ok", quarter: "2027-Q1" });
        expect((await reminders(s, { country: "BE", today: "2027-03-05" }))!.flexiOk).toEqual([
          { staffId: "cy-a", name: "Cy", quarter: "2027-Q2" },
        ]);
        await addDocument(s, ctx(), "cy-a", { kind: "flexi_ok", quarter: "2027-Q2" });
        expect((await reminders(s, { country: "BE", today: "2027-03-05" }))!.flexiOk).toEqual([]);
      });
    });

    it("says which papers run out within 30 days while the contract goes on", async () => {
      await a(async (s) => {
        await addDocument(s, ctx(), "ann-a", { kind: "student_contract", from: "2027-01-01", to: "2027-03-20" });
        await addDocument(s, ctx(), "ann-a", { kind: "enrolment", from: "2026-09-01", to: "2027-08-31" });
        expect((await reminders(s, { country: "BE", today: "2027-03-05" }))!.expiring).toEqual([
          { staffId: "ann-a", name: "Ann", kind: "student_contract", to: "2027-03-20" },
        ]);
        expect((await reminders(s, { country: "BE", today: "2027-02-01" }))!.expiring).toEqual([]);
        expect((await reminders(s, { country: "BE", today: "2027-03-21" }))!.expiring).toEqual([]);
      });
    });

    it("lists the declarations due before the end of tomorrow and counts blocked shifts ahead", async () => {
      await a(async (s) => {
        const add = async (staffId: string, day: string) =>
          (await addShift(s, ctx(), { siteId: "main-a", staffId, day, start: "18:00", end: "22:00" }, NOW)).shift.id;
        const tomorrow = await add("bob-a", "2027-03-06");
        await add("bob-a", "2027-03-09");
        await add("ann-a", "2027-03-22"); // after her student contract on record: blocked
        let r = (await reminders(s, { country: "BE", today: "2027-03-05" }))!;
        expect(r.dimona.map((l) => [l.key, l.status])).toEqual([[`day:${tomorrow}`, "todo"]]);
        // Outside the next 14 days.
        expect(r.blocked).toBe(0);
        r = (await reminders(s, { country: "BE", today: "2027-03-10" }))!;
        expect(r.blocked).toBe(1);
        // Overdue ones stay for a week, until they are marked.
        expect(r.dimona.length).toBe(2);
        await markFiled(s, { key: `day:${tomorrow}`, from: "2027-03-01", to: "2027-03-31", userId: "u1" });
        expect((await reminders(s, { country: "BE", today: "2027-03-05" }))!.dimona).toEqual([]);
      });
    });

    it("reads from the publishes who was told a shift inside the notice, and whose shift was taken away inside it", async () => {
      await withCompany(db, "b", async (s) => {
        const add = async (staffId: string, day: string) =>
          (await addShift(s, ctx(), { siteId: "main-b", staffId, day, start: "10:00", end: "14:00" }, NOW)).shift.id;
        const tue = await add("ann-b", "2027-01-05");
        const wed = await add("ann-b", "2027-01-06");
        await add("bob-b", "2027-01-05"); // fixed days and hours: no notice term
        // Told on Saturday 2 January: Saturday and Monday before Tuesday, one more before Wednesday.
        const first = await publish(s, { siteId: "main-b", from: "2027-01-04", to: "2027-01-10" }, { userId: "u1" }, NOW);
        const year = { country: "BE", from: "2027-01-01", to: "2027-12-31" };
        expect(await lateChanges(s, year)).toMatchObject([
          {
            eventId: first.eventId,
            toldOn: "2027-01-02",
            shiftId: tue,
            staffId: "ann-b",
            name: "Ann",
            day: "2027-01-05",
            kind: "late",
            workingDays: 2,
            notice: 3,
          },
        ]);
        // Tuesday morning: Wednesday's shift moves and is then taken off.
        const tuesday = Date.UTC(2027, 0, 5, 8);
        await updateShift(s, ctx(), wed, { start: "12:00", end: "16:00" }, "one", tuesday);
        await publish(s, { siteId: "main-b", from: "2027-01-04", to: "2027-01-10" }, { userId: "u1" }, tuesday);
        await removeShift(s, ctx(), wed);
        await publish(s, { siteId: "main-b", from: "2027-01-04", to: "2027-01-10" }, { userId: "u1" }, tuesday + 60_000);
        const found = await lateChanges(s, year);
        expect(found.map((f) => [f.day, f.kind, f.workingDays, f.toldOn])).toEqual([
          ["2027-01-06", "owed", 1, "2027-01-05"],
          ["2027-01-06", "late", 1, "2027-01-05"],
          ["2027-01-05", "late", 2, "2027-01-02"],
        ]);
        expect(found[0]!.before?.startMin).toBe(720);
        expect(found[0]!.after).toBeNull();
        expect(await lateChanges(s, { ...year, siteId: "bar-b" })).toEqual([]);
        expect((await lateChanges(s, { ...year, from: "2027-01-06" })).length).toBe(2);
      });
      // Another business reads none of it.
      await a(async (s) => expect(await lateChanges(s, { country: "BE", from: "2027-01-01", to: "2027-01-31" })).toEqual([]));
    });
  });
}
