import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  approveWeek,
  attendanceFigures,
  candidatesFor,
  clockAction,
  correctClock,
  clockEvents,
  dayBoard,
  hoursCsv,
  hoursRows,
  lateMinutes,
  listAbsences,
  markAbsence,
  momentOf,
  publish,
  reopenWeek,
  setLateMinutes,
  setRemark,
  timesheetOf,
  timesheetsOfWeek,
  unmarkAbsence,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/*
 * A week worked out by hand (Brussels, UTC+1; Monday 4 January 2027):
 *   Ann cook 09:00-17:00, 30 min break, Monday: clocks in 09:12, break 12:00-12:30, out 17:20.
 *     worked 09:12 to 17:20 is 488 min, less 30 = 458. Planned 450. Late in by 12 (over 5), late out by 20.
 *   Ann Tuesday 10:00-14:00 (240 planned): clocks in 09:50 and out 14:00: worked 250. Early in by 10.
 *   Bob server Monday 18:00-23:00 (300): sick, marked by a manager. No clock.
 *   Cy server Monday 09:00-13:00 (240): never comes, marked no-show.
 *   Bob Wednesday 18:00-22:00 (240): not marked, never clocked.
 */
const Z = "Europe/Brussels";
const at = (day: string, hhmm: string) => momentOf(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), Z);
const AFTER = Date.UTC(2027, 0, 20, 12);
const MON = "2027-01-04";
const TUE = "2027-01-05";
const WED = "2027-01-06";

for (const target of TARGETS) {
  describe(`a worked week on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const ids = {} as Record<"annMon" | "annTue" | "bobMon" | "cyMon" | "bobWed", string>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const clock = (
      s: Parameters<Parameters<typeof a>[0]>[0],
      staffId: string,
      action: "in" | "out" | "break_start" | "break_end",
      day: string,
      hhmm: string,
    ) => clockAction(s, { staffId, source: "phone", userId: null, action }, at(day, hhmm));
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      await contract(admin, { id: "c-ann", staff: "ann-a", type: "OTH", from: "2026-01-01" });
      await contract(admin, { id: "c-bob", staff: "bob-a", type: "FLX", from: "2026-06-01", to: "2027-01-05" });
      await admin.kysely
        .insertInto("staff_positions")
        .values({ id: "sp1", company_id: "a", staff_id: "ann-a", position_id: "cook-a" })
        .execute();
      await admin.kysely
        .insertInto("staff_positions")
        .values({ id: "sp2", company_id: "a", staff_id: "cy-a", position_id: "cook-a" })
        .execute();
      await a(async (s) => {
        const add = async (
          key: keyof typeof ids,
          staffId: string,
          positionId: string,
          day: string,
          start: string,
          end: string,
          breakMinutes = 0,
        ) => {
          ids[key] = (await addShift(s, ctx(), { siteId: "main-a", staffId, positionId, day, start, end, breakMinutes }, NOW)).shift.id;
        };
        await add("annMon", "ann-a", "cook-a", MON, "09:00", "17:00", 30);
        await add("annTue", "ann-a", "cook-a", TUE, "10:00", "14:00");
        await add("bobMon", "bob-a", "server-a", MON, "18:00", "23:00");
        await add("cyMon", "cy-a", "cook-a", MON, "09:00", "13:00");
        await add("bobWed", "bob-a", "server-a", WED, "18:00", "22:00");
        await publish(s, { siteId: "main-a", from: MON, to: "2027-01-10" }, { userId: "u1" }, NOW);
        await clock(s, "ann-a", "in", MON, "09:12");
        await clock(s, "ann-a", "break_start", MON, "12:00");
        await clock(s, "ann-a", "break_end", MON, "12:30");
        await clock(s, "ann-a", "out", MON, "17:20");
        await clock(s, "ann-a", "in", TUE, "09:50");
        await clock(s, "ann-a", "out", TUE, "14:00");
      });
    }, 60_000);
    afterAll(async () => close());

    describe("the day board", () => {
      it("follows a day from waiting to late to missed, and a person from in to done", async () => {
        await a(async (s) => {
          const row = async (when: string, name: string) =>
            (await dayBoard(s, { day: MON, now: at(MON, when) })).rows.find((r) => r.name === name)!;
          expect((await row("08:00", "Ann")).status).toBe("waiting");
          // No clock-in 4 minutes after the start is still waiting; 5 minutes is late.
          expect((await row("09:04", "Cy")).status).toBe("waiting");
          expect((await row("09:05", "Cy")).status).toBe("late");
          expect((await row("13:00", "Cy")).status).toBe("missed");
          expect(await row("10:12", "Ann")).toMatchObject({
            status: "in",
            since: at(MON, "09:12"),
            workedMin: 60,
            noShift: false,
            stillIn: false,
          });
          expect(await row("12:10", "Ann")).toMatchObject({ status: "break", since: at(MON, "12:00") });
          expect(await row("17:30", "Ann")).toMatchObject({ status: "done", workedMin: 458 });
          const events = (await row("17:30", "Ann")).events;
          expect(events.map((e) => e.type)).toEqual(["clock.in", "break.start", "break.end", "clock.out"]);
        });
      });
      it("shows someone still in an hour after their shift, an absence, and work without a shift", async () => {
        await a(async (s) => {
          // Cy comes in on Wednesday with no shift, and forgets to leave.
          await clockAction(s, { staffId: "cy-a", source: "phone", userId: null, action: "in", siteId: "main-a" }, at(WED, "14:00"));
          const board = await dayBoard(s, { day: WED, now: at(WED, "23:30") });
          const cy = board.rows.find((r) => r.name === "Cy")!;
          expect(cy).toMatchObject({ noShift: true, status: "in" });
          expect(board.rows.find((r) => r.name === "Bob")!.status).toBe("missed");
        });
      });
      it("keeps the late limit as a setting between 0 and 120", async () => {
        await a(async (s) => {
          expect(await lateMinutes(s)).toBe(5);
          expect(await setLateMinutes(s, 15, NOW)).toBe(15);
          expect(await lateMinutes(s)).toBe(15);
          expect((await dayBoard(s, { day: MON, now: at(MON, "09:10") })).rows.find((r) => r.name === "Cy")!.status).toBe("waiting");
          await expect(setLateMinutes(s, 121)).rejects.toThrow("0 to 120");
          await expect(setLateMinutes(s, "soon")).rejects.toThrow("whole number");
          await setLateMinutes(s, 5, NOW);
        });
      });
      it("needs a real day", async () => {
        await a(async (s) => {
          await expect(dayBoard(s, { day: "monday" })).rejects.toThrow("Use a date");
        });
      });
    });

    describe("absences", () => {
      it("marks a shift, keeps the date and kind of a sick day only, and refuses what makes no sense", async () => {
        await a(async (s) => {
          const bob = await markAbsence(s, ctx(), { shiftId: ids.bobMon, kind: "sick" }, { today: "2027-01-10", now: NOW });
          expect(bob).toMatchObject({
            staffId: "bob-a",
            siteId: "main-a",
            shiftId: ids.bobMon,
            day: MON,
            startMin: 18 * 60,
            kind: "sick",
            note: null,
          });
          const cy = await markAbsence(
            s,
            ctx(),
            { shiftId: ids.cyMon, kind: "no_show", note: " did not answer " },
            { today: "2027-01-10", now: NOW },
          );
          expect(cy.note).toBe("did not answer");
          await expect(markAbsence(s, ctx(), { shiftId: ids.bobMon, kind: "other" }, { today: "2027-01-10" })).rejects.toThrow(
            "already marked",
          );
          await expect(markAbsence(s, ctx(), { shiftId: ids.bobWed, kind: "sick", note: "flu" }, { today: "2027-01-10" })).rejects.toThrow(
            "only the date is kept",
          );
          await expect(markAbsence(s, ctx(), { shiftId: ids.bobWed, kind: "sick" }, { today: "2027-01-05" })).rejects.toThrow(
            "hasn't come yet",
          );
          await expect(markAbsence(s, ctx(), { shiftId: ids.bobWed, kind: "ill" }, { today: "2027-01-10" })).rejects.toThrow(
            "Choose what happened",
          );
          await expect(markAbsence(s, ctx(), { shiftId: "nope", kind: "other" }, { today: "2027-01-10" })).rejects.toThrow(
            "isn't on the roster",
          );
          const open = (await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-07", start: "09:00", end: "12:00" }, NOW)).shift.id;
          await expect(markAbsence(s, ctx(), { shiftId: open, kind: "other" }, { today: "2027-01-10" })).rejects.toThrow(
            "Nobody has this shift",
          );
          // A shift ahead can be cancelled by the person.
          const ahead = await markAbsence(
            s,
            ctx(),
            { shiftId: ids.bobWed, kind: "cancelled", note: "wedding" },
            { today: "2027-01-05", now: NOW },
          );
          expect(ahead.kind).toBe("cancelled");
          await unmarkAbsence(s, ctx(), ahead.id);
          await expect(unmarkAbsence(s, ctx(), ahead.id)).rejects.toThrow("already taken off");
          expect((await listAbsences(s, { from: MON, to: "2027-01-10" })).map((x) => [x.day, x.kind])).toEqual(
            [
              [MON, "no_show"],
              [MON, "sick"],
            ].sort(),
          );
          expect(await listAbsences(s, { from: MON, to: "2027-01-10", staffId: "bob-a" })).toHaveLength(1);
        });
      });
      it("lists who could take a shift instead: the position, free, not the person who is away", async () => {
        await a(async (s) => {
          // Cy is away from the 09:00 cook shift. Ann does cook but is working then; nobody else cooks.
          expect(await candidatesFor(s, ids.cyMon)).toEqual([]);
          // Tuesday afternoon, the cook shift is Ann's 10:00 to 14:00: Cy cooks and is free.
          expect(await candidatesFor(s, ids.annTue)).toEqual([{ staffId: "cy-a", name: "Cy" }]);
          await expect(candidatesFor(s, "nope")).rejects.toThrow("isn't on the roster");
        });
      });
    });

    describe("attendance figures", () => {
      it("counts marks and early or late clock-ins and clock-outs from the limit, nothing more", async () => {
        await a(async (s) => {
          const r = await attendanceFigures(s, { from: MON, to: "2027-01-10", now: AFTER });
          expect(r.lateMinutes).toBe(5);
          const by = Object.fromEntries(r.people.map((p) => [p.name, p]));
          // Ann: Monday in 12 minutes late, out 20 minutes late; Tuesday in 10 minutes early, out on time.
          expect(by.Ann).toMatchObject({ shifts: 2, lateIn: 1, earlyIn: 1, lateOut: 1, earlyOut: 0, cancelled: 0, noShow: 0, sick: 0 });
          expect(by.Bob).toMatchObject({ shifts: 2, sick: 1, lateIn: 0 });
          expect(by.Cy).toMatchObject({ shifts: 1, noShow: 1 });
          expect(r.people.map((p) => p.name)).toEqual(["Ann", "Bob", "Cy"]);
          const one = await attendanceFigures(s, { from: MON, to: "2027-01-10", staffId: "ann-a", now: AFTER });
          expect(one.people.map((p) => p.name)).toEqual(["Ann"]);
          // A team is a list of people: only they are counted.
          const team = await attendanceFigures(s, { from: MON, to: "2027-01-10", staffIds: ["bob-a", "cy-a"], now: AFTER });
          expect(team.people.map((p) => p.name)).toEqual(["Bob", "Cy"]);
          expect((await attendanceFigures(s, { from: MON, to: "2027-01-10", staffIds: [], now: AFTER })).people).toEqual([]);
          // A shift that has not ended is not counted yet.
          const early = await attendanceFigures(s, { from: MON, to: MON, now: at(MON, "10:00") });
          expect(early.people.find((p) => p.name === "Ann")!.shifts).toBe(0);
        });
      });
    });

    describe("timesheets", () => {
      it("sets planned against worked per day with flags", async () => {
        await a(async (s) => {
          const sheet = await timesheetOf(s, "ann-a", "2027-01-07", { now: AFTER });
          expect(sheet).toMatchObject({
            weekStart: MON,
            weekEnd: "2027-01-10",
            status: "open",
            plannedMin: 450 + 240,
            workedMin: 458 + 250,
            notReady: null,
          });
          expect(sheet.lines.map((l) => [l.day, l.plannedMin, l.workedMin])).toEqual([
            [MON, 450, 458],
            [TUE, 240, 250],
            [WED, 0, 0],
            ["2027-01-07", 0, 0],
            ["2027-01-08", 0, 0],
            ["2027-01-09", 0, 0],
            ["2027-01-10", 0, 0],
          ]);
          expect(sheet.lines[0]!.sessions[0]).toMatchObject({ breakMin: 30, workedMin: 458, corrected: false });
          const bob = await timesheetOf(s, "bob-a", MON, { now: AFTER });
          expect(bob.lines[0]).toMatchObject({ absence: "sick", plannedMin: 300, flags: [] });
          expect(bob.lines[2]).toMatchObject({ plannedMin: 240, workedMin: 0, flags: ["no_clock"] });
          await expect(timesheetOf(s, "nobody", MON)).rejects.toThrow("staff list");
        });
      });
      it("is not ready while the week runs or someone is still clocked in", async () => {
        await a(async (s) => {
          expect((await timesheetOf(s, "ann-a", MON, { now: at(TUE, "12:00"), today: TUE })).notReady).toBe("The week isn't over yet.");
          const cy = await timesheetOf(s, "cy-a", MON, { now: AFTER });
          expect(cy.lines[2]!.flags).toEqual(["no_shift", "open"]);
          expect(cy.notReady).toContain("still clocked in");
          await expect(
            approveWeek(s, { staffId: "cy-a", week: MON, userId: "m1", own: false, mayApproveOwn: false }, { now: AFTER }),
          ).rejects.toThrow("still clocked in");
          // The manager writes in the missing clock-out, with a reason, and the week is ready.
          await correctClock(
            s,
            { staffId: "cy-a", day: WED, as: "clock.out", time: "18:00", reason: "Forgot to clock out" },
            { userId: "m1" },
            AFTER,
          );
          const fixed = await timesheetOf(s, "cy-a", MON, { now: AFTER });
          expect(fixed.notReady).toBeNull();
          expect(fixed.lines[2]).toMatchObject({ workedMin: 240, flags: ["no_shift"] });
          expect(fixed.lines[2]!.sessions[0]!.corrected).toBe(true);
        });
      });
      it("keeps the person's remark until the week is approved", async () => {
        await a(async (s) => {
          await setRemark(s, "ann-a", MON, " I stayed to clean ", NOW);
          expect((await timesheetOf(s, "ann-a", MON, { now: AFTER })).remark).toBe("I stayed to clean");
          await setRemark(s, "ann-a", MON, "", NOW);
          expect((await timesheetOf(s, "ann-a", MON, { now: AFTER })).remark).toBeNull();
          await expect(setRemark(s, "ann-a", MON, "x".repeat(501), NOW)).rejects.toThrow("under 500");
          await setRemark(s, "ann-a", MON, "I stayed to clean", NOW);
        });
      });
      it("approves a finished week, freezes its lines, and refuses a second approval, an own approval and a change", async () => {
        await a(async (s) => {
          await expect(
            approveWeek(s, { staffId: "ann-a", week: MON, userId: "u9", own: true, mayApproveOwn: false }, { now: AFTER }),
          ).rejects.toThrow("approve your own");
          const done = await approveWeek(
            s,
            { staffId: "ann-a", week: MON, userId: "m1", own: false, mayApproveOwn: false },
            { now: AFTER },
          );
          expect(done).toMatchObject({
            status: "approved",
            approvedBy: "m1",
            approvedAt: AFTER,
            workedMin: 708,
            remark: "I stayed to clean",
            notReady: null,
          });
          await expect(
            approveWeek(s, { staffId: "ann-a", week: MON, userId: "m1", own: false, mayApproveOwn: false }, { now: AFTER }),
          ).rejects.toThrow("already approved");
          await expect(setRemark(s, "ann-a", MON, "later", NOW)).rejects.toThrow("approved");
          const [first] = await clockEvents(s, { from: MON, to: MON, staffId: "ann-a" });
          await expect(
            correctClock(s, { staffId: "ann-a", day: MON, eventId: first!.id, time: "09:00", reason: "fix" }, { userId: "m1" }, AFTER),
          ).rejects.toThrow("approved");
          // The copy stays as it was even if the roster moves afterwards.
          await s
            .updateTable("shifts")
            .set({ end_min: 18 * 60 })
            .where("id", "=", ids.annMon)
            .execute();
          await publish(s, { siteId: "main-a", from: MON, to: "2027-01-10" }, { userId: "u1" }, NOW);
          expect((await timesheetOf(s, "ann-a", MON, { now: AFTER })).plannedMin).toBe(690);
        });
      });
      it("hands only approved weeks to the export, one line a session, with the contract type of that day", async () => {
        await a(async (s) => {
          await approveWeek(s, { staffId: "cy-a", week: MON, userId: "m1", own: false, mayApproveOwn: false }, { now: AFTER });
          const rows = await hoursRows(s, { from: MON, to: "2027-01-10", now: AFTER });
          expect(rows).toEqual([
            ["Ann", "OTH", "main", MON, "09:12", "17:20", "30", "7.63"],
            ["Ann", "OTH", "main", TUE, "09:50", "14:00", "0", "4.17"],
            ["Cy", "", "main", WED, "14:00", "18:00", "0", "4.00"],
          ]);
          const csv = await hoursCsv(s, { from: MON, to: "2027-01-10", semicolon: true, now: AFTER });
          expect(csv.startsWith("﻿Person;Contract type;Site;Day;Clocked in;Clocked out;Break (min);Worked (hours)\r\n")).toBe(true);
          expect(csv).toContain("Ann;OTH;main;2027-01-04;09:12;17:20;30;7,63\r\n");
          expect(await hoursRows(s, { from: "2027-01-05", to: "2027-01-05", now: AFTER })).toEqual([
            ["Ann", "OTH", "main", TUE, "09:50", "14:00", "0", "4.17"],
          ]);
          expect((await timesheetsOfWeek(s, MON, { now: AFTER })).map((t) => [t.name, t.status])).toEqual([
            ["Ann", "approved"],
            ["Bob", "open"],
            ["Cy", "approved"],
          ]);
        });
      });
      it("reopens a week and works it out afresh", async () => {
        await a(async (s) => {
          await expect(reopenWeek(s, "bob-a", MON, { now: AFTER })).rejects.toThrow("isn't approved");
          const open = await reopenWeek(s, "ann-a", MON, { now: AFTER });
          expect(open).toMatchObject({ status: "open", approvedBy: null, approvedAt: null, plannedMin: 750 });
        });
      });
    });
  });
}
