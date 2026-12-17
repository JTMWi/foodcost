import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  clockAction,
  clockEvents,
  clockStatus,
  correctClock,
  momentOf,
  publish,
  sessionMinutes,
  sessionsOf,
} from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* The clock, worked by hand. Brussels is UTC+1 in January; 4 January 2027 is a Monday. */
const Z = "Europe/Brussels";
const LATER = Date.UTC(2027, 1, 1);
const at = (day: string, hhmm: string) => momentOf(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), Z);

for (const target of TARGETS) {
  describe(`the clock on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let shiftId = "";
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const phone = { staffId: "ann-a", source: "phone" as const, userId: "u1" };
    beforeAll(async () => {
      ({ db, close } = await world(target));
      await a(async (s) => {
        // Monday 09:00 to 17:00 with a half hour break, told to staff.
        shiftId = (
          await addShift(
            s,
            ctx(),
            { siteId: "main-a", staffId: "ann-a", day: "2027-01-04", start: "09:00", end: "17:00", breakMinutes: 30 },
            NOW,
          )
        ).shift.id;
        await publish(s, { siteId: "main-a", from: "2027-01-04", to: "2027-01-10" }, { userId: "u1" }, NOW);
      });
    }, 60_000);
    afterAll(async () => close());

    it("starts out, links a clock-in to the nearest told shift, and counts what was worked", async () => {
      await a(async (s) => {
        expect((await clockStatus(s, "ann-a", at("2027-01-04", "08:00"))).status).toBe("out");
        const inn = await clockAction(s, { ...phone, action: "in", eventId: "ev-in-0001" }, at("2027-01-04", "08:50"));
        expect(inn).toMatchObject({ status: "in", siteId: "main-a", shiftId, workedMin: 0, forgotten: false });
        const brk = await clockAction(s, { ...phone, action: "break_start" }, at("2027-01-04", "12:00"));
        expect(brk.status).toBe("break");
        expect(brk.since).toBe(at("2027-01-04", "12:00"));
        expect((await clockAction(s, { ...phone, action: "break_end" }, at("2027-01-04", "12:30"))).status).toBe("in");
        const out = await clockAction(s, { ...phone, action: "out" }, at("2027-01-04", "17:05"));
        // 08:50 to 17:05 is 495 minutes, less the 30 minute break.
        expect(out).toMatchObject({ status: "out", todayMin: 465, forgotten: false });
        const [session] = sessionsOf(await clockEvents(s, { from: "2027-01-04", to: "2027-01-04", staffId: "ann-a" }));
        expect(session).toMatchObject({ staffId: "ann-a", siteId: "main-a", shiftId, day: "2027-01-04", corrected: false });
        expect(sessionMinutes(session!, NOW)).toBe(465);
      });
    });

    it("is one clock: in by one way and out by another is one session", async () => {
      await a(async (s) => {
        const day = "2027-01-12";
        const as = (source: "kiosk" | "till" | "nfc" | "phone") => ({ staffId: "ann-a", source, userId: null, siteId: "main-a" });
        // In on the kiosk, a break started on the till and ended on the tag, out on the phone.
        await clockAction(s, { ...as("kiosk"), action: "in" }, at(day, "09:00"));
        expect((await clockAction(s, { ...as("till"), action: "break_start" }, at(day, "12:00"))).status).toBe("break");
        expect((await clockAction(s, { ...as("nfc"), action: "break_end" }, at(day, "12:30"))).status).toBe("in");
        await clockAction(s, { ...as("phone"), action: "out" }, at(day, "17:00"));
        // In on the phone and out on the till, the next day.
        const next = "2027-01-13";
        await clockAction(s, { ...as("phone"), action: "in" }, at(next, "10:00"));
        expect((await clockAction(s, { ...as("till"), action: "out" }, at(next, "14:00"))).status).toBe("out");
        const events = await clockEvents(s, { from: day, to: next, staffId: "ann-a" });
        expect(events.map((e) => [e.type, e.source])).toEqual([
          ["clock.in", "kiosk"],
          ["break.start", "till"],
          ["break.end", "nfc"],
          ["clock.out", "phone"],
          ["clock.in", "phone"],
          ["clock.out", "till"],
        ]);
        const sessions = sessionsOf(events);
        // 09:00 to 17:00 less a half hour break, then 10:00 to 14:00.
        expect(sessions.map((x) => sessionMinutes(x, NOW))).toEqual([450, 240]);
      });
    });

    it("records a repeated send once and refuses a reused id for something else", async () => {
      await a(async (s) => {
        const first = await clockAction(
          s,
          { staffId: "bob-a", source: "phone", userId: "u1", action: "in", eventId: "ev-bob-0001", siteId: "main-a" },
          at("2027-01-05", "10:00"),
        );
        const again = await clockAction(
          s,
          { staffId: "bob-a", source: "phone", userId: "u1", action: "in", eventId: "ev-bob-0001", siteId: "main-a" },
          at("2027-01-05", "10:00") + 5_000,
        );
        expect(again).toEqual(first);
        const rows = await s.selectFrom("events").select("id").where("id", "=", "ev-bob-0001").execute();
        expect(rows).toHaveLength(1);
        await expect(
          clockAction(
            s,
            { staffId: "bob-a", source: "phone", userId: "u1", action: "out", eventId: "ev-bob-0001" },
            at("2027-01-05", "11:00"),
          ),
        ).rejects.toThrow("already used for something else");
        await clockAction(s, { staffId: "bob-a", source: "phone", userId: "u1", action: "out" }, at("2027-01-05", "11:00"));
      });
    });

    it("refuses what makes no sense, in plain words", async () => {
      await a(async (s) => {
        const t = at("2027-01-06", "10:00");
        await expect(clockAction(s, { ...phone, action: "out" }, t)).rejects.toThrow("You are not clocked in.");
        await expect(clockAction(s, { ...phone, action: "break_start" }, t)).rejects.toThrow("Clock in first.");
        await clockAction(s, { ...phone, action: "in", siteId: "bar-a" }, t);
        await expect(clockAction(s, { ...phone, action: "in", siteId: "bar-a" }, t + 1000)).rejects.toThrow("already clocked in");
        await expect(clockAction(s, { ...phone, action: "break_end" }, t + 1000)).rejects.toThrow("not on a break");
        await clockAction(s, { ...phone, action: "break_start" }, t + 60_000);
        await expect(clockAction(s, { ...phone, action: "break_start" }, t + 61_000)).rejects.toThrow("already on a break");
        await expect(clockAction(s, { ...phone, action: "out" }, t + 62_000)).rejects.toThrow("End the break");
        await clockAction(s, { ...phone, action: "break_end" }, t + 120_000);
        await clockAction(s, { ...phone, action: "out" }, t + 180_000);
        await expect(clockAction(s, { ...phone, action: "nap" as never }, t)).rejects.toThrow("Choose what to do");
        await expect(clockAction(s, { ...phone, source: "carrier-pigeon" as never, action: "in" }, t)).rejects.toThrow("isn't known");
        await expect(clockAction(s, { staffId: "nobody", source: "phone", userId: null, action: "in" }, t)).rejects.toThrow("staff list");
        await expect(clockAction(s, { staffId: "gone-a", source: "phone", userId: null, action: "in" }, t)).rejects.toThrow("staff list");
      });
    });

    it("needs a place when there is no shift and several places, and keeps the small hours with the evening before", async () => {
      await a(async (s) => {
        const t = at("2027-01-08", "01:30");
        await expect(clockAction(s, { staffId: "cy-a", source: "phone", userId: null, action: "in" }, t)).rejects.toThrow(
          "Choose the place you are at.",
        );
        await expect(
          clockAction(s, { staffId: "cy-a", source: "phone", userId: null, action: "in", siteId: "closed-a" }, t),
        ).rejects.toThrow("Choose the place");
        await clockAction(s, { staffId: "cy-a", source: "phone", userId: null, action: "in", siteId: "bar-a" }, t);
        const events = await clockEvents(s, { from: "2027-01-07", to: "2027-01-07", staffId: "cy-a" });
        expect(events.map((e) => [e.type, e.day, e.shiftId])).toEqual([["clock.in", "2027-01-07", null]]);
        await clockAction(s, { staffId: "cy-a", source: "phone", userId: null, action: "out" }, at("2027-01-08", "03:00"));
      });
    });

    it("lets a session that was never closed lapse, so the person can clock in again", async () => {
      await a(async (s) => {
        await clockAction(
          s,
          { staffId: "bob-a", source: "phone", userId: null, action: "in", siteId: "main-a" },
          at("2027-01-11", "09:00"),
        );
        const later = at("2027-01-12", "12:00");
        expect(await clockStatus(s, "bob-a", at("2027-01-11", "10:00"))).toMatchObject({ status: "in", workedMin: 60 });
        expect(await clockStatus(s, "bob-a", later)).toMatchObject({ status: "out", forgotten: true });
        expect(
          (await clockAction(s, { staffId: "bob-a", source: "phone", userId: null, action: "in", siteId: "main-a" }, later)).status,
        ).toBe("in");
      });
    });

    it("keeps one business apart from another", async () => {
      await withCompany(db, "b", async (s) => {
        expect((await clockStatus(s, "ann-b", at("2027-01-04", "10:00"))).status).toBe("out");
        expect(await clockEvents(s, { from: "2027-01-01", to: "2027-01-31" })).toEqual([]);
      });
    });

    describe("corrections", () => {
      it("moves, adds and removes a time with a reason, and never edits an event", async () => {
        await a(async (s) => {
          const day = "2027-01-04";
          const [inEvent, brkStart, , outEvent] = await clockEvents(s, { from: day, to: day, staffId: "ann-a" });
          await expect(
            correctClock(s, { staffId: "ann-a", day, eventId: outEvent!.id, time: "17:00", reason: "" }, { userId: "m1" }, LATER),
          ).rejects.toThrow("Write why");
          // Moving the clock-out to 17:00 gives 08:50 to 17:00, 490 minutes, less 30.
          await correctClock(
            s,
            { staffId: "ann-a", day, eventId: outEvent!.id, time: "17:00", reason: "Left on time" },
            { userId: "m1" },
            LATER,
          );
          let [session] = sessionsOf(await clockEvents(s, { from: day, to: day, staffId: "ann-a" }));
          expect(sessionMinutes(session!, NOW)).toBe(460);
          expect(session!.corrected).toBe(true);
          // The original event row is untouched.
          const raw = await s.selectFrom("events").select(["at", "type"]).where("id", "=", outEvent!.id).executeTakeFirstOrThrow();
          expect(Number(raw.at)).toBe(at(day, "17:05"));
          // Taking the break away gives the full 490.
          await correctClock(
            s,
            { staffId: "ann-a", day, eventId: brkStart!.id, remove: true, reason: "No break taken" },
            { userId: "m1" },
            LATER,
          );
          expect((await clockEvents(s, { from: day, to: day, staffId: "ann-a" })).map((e) => e.type)).toEqual(["clock.in", "clock.out"]);
          void inEvent;
          [session] = sessionsOf(await clockEvents(s, { from: day, to: day, staffId: "ann-a" }));
          expect(sessionMinutes(session!, NOW)).toBe(490);
          const written = await s
            .selectFrom("events")
            .select(["type", "payload", "user_id"])
            .where("type", "=", "clock.corrected")
            .execute();
          // Taking the break away wrote one correction for each half of it.
          expect(written).toHaveLength(3);
          expect(JSON.parse(written[0]!.payload)).toMatchObject({
            staffId: "ann-a",
            targetEventId: outEvent!.id,
            reason: "Left on time",
            was: at(day, "17:05"),
          });
          expect(written[0]!.user_id).toBe("m1");
        });
      });
      it("writes in a missing clock-out, even after midnight", async () => {
        await a(async (s) => {
          const t = at("2027-01-13", "20:00");
          await clockAction(s, { staffId: "cy-a", source: "phone", userId: null, action: "in", siteId: "main-a" }, t);
          await correctClock(
            s,
            { staffId: "cy-a", day: "2027-01-13", as: "clock.out", time: "01:15", onDay: "2027-01-14", reason: "Forgot to clock out" },
            { userId: "m1" },
            at("2027-01-14", "09:00"),
          );
          const [session] = sessionsOf(await clockEvents(s, { from: "2027-01-13", to: "2027-01-13", staffId: "cy-a" }));
          expect(sessionMinutes(session!, NOW)).toBe(5 * 60 + 15);
          expect(session!.corrected).toBe(true);
        });
      });
      it("refuses times out of order, in the future, a missing event and the wrong kind", async () => {
        await a(async (s) => {
          const day = "2027-01-04";
          const ev = await clockEvents(s, { from: day, to: day, staffId: "ann-a" });
          await expect(
            correctClock(s, { staffId: "ann-a", day, eventId: ev[0]!.id, time: "18:00", reason: "typo" }, { userId: "m1" }, LATER),
          ).rejects.toThrow("out of order");
          await expect(
            correctClock(s, { staffId: "ann-a", day, eventId: "nope", time: "10:00", reason: "typo" }, { userId: "m1" }, LATER),
          ).rejects.toThrow("changed or is gone");
          await expect(
            correctClock(s, { staffId: "ann-a", day, as: "clock.nap", time: "10:00", reason: "typo" }, { userId: "m1" }, LATER),
          ).rejects.toThrow("what the missing time is");
          await expect(
            correctClock(s, { staffId: "ann-a", day, as: "break.start", time: "ten", reason: "typo" }, { userId: "m1" }, LATER),
          ).rejects.toThrow("hours and minutes");
          await expect(
            correctClock(
              s,
              { staffId: "ann-a", day, eventId: ev[0]!.id, time: "08:00", onDay: "2027-02-01", reason: "typo" },
              { userId: "m1" },
              LATER,
            ),
          ).rejects.toThrow("within a day");
          await expect(
            correctClock(s, { staffId: "ann-a", day, eventId: ev[0]!.id, time: "08:00", reason: "x".repeat(301) }, { userId: "m1" }, LATER),
          ).rejects.toThrow("under 300");
          await expect(
            correctClock(
              s,
              { staffId: "ann-a", day: "2027-01-02", as: "clock.in", time: "09:00", reason: "future" },
              { userId: "m1" },
              at("2027-01-02", "08:00"),
            ),
          ).rejects.toThrow("hasn't happened yet");
          await expect(
            correctClock(s, { staffId: "nobody", day, as: "clock.in", time: "09:00", reason: "who" }, { userId: "m1" }, LATER),
          ).rejects.toThrow("staff list");
        });
      });
      it("refuses a week that is approved", async () => {
        await a(async (s) => {
          await s
            .insertInto("timesheets", {
              id: "ts-lock",
              staff_id: "ann-a",
              week_start: "2027-01-04",
              remark: null,
              status: "approved",
              approved_by: "m1",
              approved_at: NOW,
              lines: "[]",
              created_at: NOW,
            })
            .execute();
          const [e] = await clockEvents(s, { from: "2027-01-04", to: "2027-01-04", staffId: "ann-a" });
          await expect(
            correctClock(
              s,
              { staffId: "ann-a", day: "2027-01-04", eventId: e!.id, time: "08:45", reason: "late fix" },
              { userId: "m1" },
              LATER,
            ),
          ).rejects.toThrow("approved");
          await s.deleteFrom("timesheets").where("id", "=", "ts-lock").execute();
        });
      });
    });
  });
}
