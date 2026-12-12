import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, copyWeek, getShift, listShifts, rangeOf, removeShift, scopeOf, updateShift } from "../src/index.ts";
import { ctx, inCompany, lastBatch, NOW, world } from "./setup.ts";

/* The working roster (ADR 0019). 4 January 2027 is a Monday. */
describe("what a request may ask for", () => {
  it("reads which shifts of a repeat a change is for", () => {
    expect(scopeOf(undefined)).toBe("one");
    expect(scopeOf("")).toBe("one");
    expect(scopeOf("following")).toBe("following");
    expect(scopeOf("all")).toBe("all");
    expect(() => scopeOf("some")).toThrow("Choose: this shift, this and the following, or all of them.");
  });
  it("reads a range of days", () => {
    expect(rangeOf("2027-01-04", "2027-01-10")).toEqual({ from: "2027-01-04", to: "2027-01-10" });
    expect(rangeOf("2027-01-04", "2027-01-04")).toEqual({ from: "2027-01-04", to: "2027-01-04" });
    expect(() => rangeOf("2027-01-04", "2027-01-03")).toThrow("The last day can't be before the first.");
    expect(() => rangeOf("2027-01-04", "2028-06-01")).toThrow("Ask for at most a year at a time.");
    expect(() => rangeOf("", "2027-01-03")).toThrow("Use a date like 2027-01-31.");
  });
});

for (const target of TARGETS) {
  describe(`shifts on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<ReturnType<typeof inCompany>>[0] extends (s: infer S) => unknown ? (s: S) => Promise<T> : never) =>
      inCompany(db, "a")(fn);
    const inB = <T>(fn: Parameters<ReturnType<typeof inCompany>>[0] extends (s: infer S) => unknown ? (s: S) => Promise<T> : never) =>
      inCompany(db, "b")(fn);
    const evening = { siteId: "main-a", positionId: "cook-a", staffId: "ann-a", day: "2027-01-04", start: "18:00", end: "23:00" };
    let annId = "";
    let bobId = "";

    it("adds a shift and works out its length", async () => {
      await inA(async (s) => {
        const { shift, made } = await addShift(s, ctx(), { ...evening, breakMinutes: 30, note: " Bring knives " }, NOW);
        annId = shift.id;
        expect(made).toBe(1);
        expect(shift).toEqual({
          id: annId,
          siteId: "main-a",
          positionId: "cook-a",
          staffId: "ann-a",
          day: "2027-01-04",
          startMin: 1080,
          endMin: 1380,
          breakMin: 30,
          note: "Bring knives",
          hideEnd: false,
          available: true,
          start: "18:00",
          end: "23:00",
          // 5 hours less half an hour.
          minutes: 270,
          seriesId: null,
          state: "never",
          told: null,
        });
      });
    });

    it("lets a shift end on the next day", async () => {
      await inA(async (s) => {
        const { shift } = await addShift(
          s,
          ctx(),
          { siteId: "bar-a", staffId: "bob-a", day: "2027-01-04", start: "20:00", end: "02:00" },
          NOW,
        );
        bobId = shift.id;
        // 02:00 on Tuesday is minute 26 x 60 of Monday.
        expect(shift).toMatchObject({
          startMin: 1200,
          endMin: 1560,
          end: "02:00",
          minutes: 360,
          positionId: null,
          breakMin: 0,
          note: null,
        });
      });
    });

    it("refuses what the business doesn't have or what makes no shift", async () => {
      await inA(async (s) => {
        const add = (patch: object) => addShift(s, ctx(), { ...evening, staffId: null, ...patch }, NOW);
        await expect(add({ siteId: "" })).rejects.toThrow("Choose the site.");
        await expect(add({ siteId: "main-b" })).rejects.toThrow("That site isn't in the list any more. Choose again.");
        await expect(add({ siteId: "closed-a" })).rejects.toThrow("That site isn't in the list any more. Choose again.");
        await expect(add({ positionId: "old-a" })).rejects.toThrow("That position isn't in the list any more. Choose again.");
        await expect(add({ staffId: "gone-a" })).rejects.toThrow("That person isn't in the list any more. Choose again.");
        await expect(add({ staffId: "ann-b" })).rejects.toThrow("That person isn't in the list any more. Choose again.");
        await expect(add({ day: "2027-02-30" })).rejects.toThrow("Use a date like 2027-01-31.");
        await expect(add({ start: "6pm" })).rejects.toThrow("Give the time as hours and minutes, such as 18:30.");
        await expect(add({ end: undefined })).rejects.toThrow("Give the time as hours and minutes, such as 18:30.");
        // 06:00 to 23:00 is 17 hours; the same time twice would be 24.
        await expect(add({ start: "06:00", end: "23:00" })).rejects.toThrow("A shift can be 16 hours at most. Check the start and end.");
        await expect(add({ start: "18:00", end: "18:00" })).rejects.toThrow("A shift can be 16 hours at most. Check the start and end.");
        await expect(add({ breakMinutes: 300 })).rejects.toThrow("The break has to be shorter than the shift.");
        await expect(add({ breakMinutes: 7.5 })).rejects.toThrow("Give the break in whole minutes.");
        await expect(add({ breakMinutes: -5 })).rejects.toThrow("Give the break in whole minutes.");
        await expect(add({ note: "x".repeat(501) })).rejects.toThrow("Keep the note under 500 characters.");
        await expect(add({ repeat: { every: "week" } })).rejects.toThrow("Say until which day it repeats, or how many times.");
        expect(await listShifts(s, { from: "2027-01-01", to: "2027-12-31" })).toHaveLength(2);
      });
    });

    it("never plans one person in two places", async () => {
      await inA(async (s) => {
        const add = (patch: object) =>
          addShift(s, ctx(), { siteId: "bar-a", staffId: "ann-a", day: "2027-01-04", start: "22:00", end: "23:30", ...patch }, NOW);
        // Another site makes no difference.
        await expect(add({})).rejects.toThrow(
          "Ann already works on 2027-01-04 from 18:00 to 23:00. Move one of the two shifts or give this one to someone else.",
        );
        await expect(add({})).rejects.toMatchObject({ field: "staffId" });
        await expect(add({ start: "12:00", end: "18:01" })).rejects.toThrow(/Ann already works/);
        // Bob works until 02:00 on Tuesday: a Tuesday shift from 01:00 runs into it, one from 02:00 does not.
        await expect(add({ staffId: "bob-a", day: "2027-01-05", start: "01:00", end: "09:00" })).rejects.toThrow(
          "Bob already works on 2027-01-04 from 20:00 to 02:00.",
        );
        // A late shift on Sunday that runs into Monday evening's start is found from the other side too.
        await expect(add({ staffId: "bob-a", day: "2027-01-03", start: "23:00", end: "08:00" })).resolves.toMatchObject({ made: 1 });
        await expect(add({ staffId: "bob-a", day: "2027-01-03", start: "12:00", end: "23:30" })).rejects.toThrow(
          "Bob already works on 2027-01-03 from 23:00 to 08:00.",
        );
        // Back to back is fine, and so are two open shifts at once.
        const after = await add({ start: "23:00", end: "23:30" });
        const next = await add({ staffId: "bob-a", day: "2027-01-05", start: "02:00", end: "09:00" });
        const open1 = await add({ staffId: null });
        const open2 = await add({ staffId: null });
        for (const made of [after, next, open1, open2]) await removeShift(s, ctx(), made.shift.id);
        // A repeat that runs into a shift on a later day makes none of its shifts.
        await expect(add({ day: "2026-12-28", start: "19:00", end: "20:00", repeat: { every: "week", count: 2 } })).rejects.toThrow(
          "Ann already works on 2027-01-04 from 18:00 to 23:00.",
        );
        expect(await listShifts(s, { from: "2026-12-01", to: "2027-01-02" })).toEqual([]);
      });
    });

    it("lists the days asked for, in order, per site, and only this business's", async () => {
      await inA(async (s) => {
        const all = await listShifts(s, { from: "2027-01-03", to: "2027-01-04" });
        // Sunday's late shift, then Monday by start time.
        expect(all.map((v) => [v.day, v.start, v.staffId])).toEqual([
          ["2027-01-03", "23:00", "bob-a"],
          ["2027-01-04", "18:00", "ann-a"],
          ["2027-01-04", "20:00", "bob-a"],
        ]);
        expect((await listShifts(s, { from: "2027-01-04", to: "2027-01-04", siteId: "main-a" })).map((v) => v.id)).toEqual([annId]);
        expect(await listShifts(s, { from: "2027-01-05", to: "2027-01-31" })).toEqual([]);
      });
      expect(await inB((s) => listShifts(s, { from: "2027-01-01", to: "2027-12-31" }))).toEqual([]);
      await expect(inB((s) => getShift(s, annId))).rejects.toThrow("That shift isn't on the roster any more.");
      await expect(inB((s) => updateShift(s, ctx(), annId, { note: "x" }))).rejects.toThrow("That shift isn't on the roster any more.");
    });

    it("changes only what is named", async () => {
      await inA(async (s) => {
        // A new start keeps the length; a new end changes it.
        expect((await updateShift(s, ctx(), annId, { start: "17:00" })).shift).toMatchObject({
          start: "17:00",
          end: "22:00",
          minutes: 270,
          note: "Bring knives",
        });
        expect((await updateShift(s, ctx(), annId, { end: "23:30" })).shift).toMatchObject({ start: "17:00", end: "23:30", minutes: 360 });
        // Moving a shift over its own old time is not an overlap.
        expect((await updateShift(s, ctx(), annId, { start: "18:00", end: "23:00" })).shift).toMatchObject({
          startMin: 1080,
          endMin: 1380,
        });
        expect((await updateShift(s, ctx(), annId, { staffId: null, positionId: null, note: "", breakMinutes: 0 })).shift).toMatchObject({
          staffId: null,
          positionId: null,
          note: null,
          breakMin: 0,
          minutes: 300,
        });
        expect(
          (await updateShift(s, ctx(), annId, { staffId: "ann-a", positionId: "cook-a", breakMinutes: 30, note: "Bring knives" })).shift
            .minutes,
        ).toBe(270);
        // Giving Bob's bar shift to Ann would put her in two places.
        await expect(updateShift(s, ctx(), bobId, { staffId: "ann-a" })).rejects.toThrow(
          /Ann already works on 2027-01-04 from 18:00 to 23:00/,
        );
        await expect(updateShift(s, ctx(), bobId, { end: "13:00" })).rejects.toThrow("A shift can be 16 hours at most.");
        await expect(updateShift(s, ctx(), "nope", { note: "x" })).rejects.toThrow("That shift isn't on the roster any more.");
        expect(await getShift(s, bobId)).toMatchObject({ staffId: "bob-a", start: "20:00", end: "02:00" });
      });
    });

    it("takes a shift off and puts it back with undo", async () => {
      await inA(async (s) => {
        const { shift } = await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-06", start: "09:00", end: "12:00" }, NOW);
        expect(await removeShift(s, ctx(), shift.id)).toEqual({ removed: 1 });
        const removal = lastBatch();
        // Nobody was told about it, so it is simply gone.
        await expect(getShift(s, shift.id)).rejects.toThrow("That shift isn't on the roster any more.");
        await undoBatch(s, ctx(), removal);
        expect(await getShift(s, shift.id)).toMatchObject({ day: "2027-01-06", start: "09:00", state: "never" });
        await removeShift(s, ctx(), shift.id);
      });
    });

    it("makes one shift for each day a repeat falls on, and changes them together", async () => {
      await inA(async (s) => {
        const { shift, made } = await addShift(
          s,
          ctx(),
          { siteId: "bar-a", positionId: "server-a", day: "2027-01-11", start: "09:00", end: "13:00", repeat: { every: "week", count: 4 } },
          NOW,
        );
        expect(made).toBe(4);
        const weeks = () => listShifts(s, { from: "2027-01-11", to: "2027-02-28", siteId: "bar-a" });
        let all = await weeks();
        expect(all.map((v) => v.day)).toEqual(["2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"]);
        expect(new Set(all.map((v) => v.seriesId))).toEqual(new Set([shift.seriesId]));
        expect(shift.seriesId).not.toBeNull();
        expect(
          await s
            .selectFrom("shift_series")
            .select(["every", "interval", "starts_on", "ends_on", "count"])
            .where("id", "=", shift.seriesId!)
            .executeTakeFirst(),
        ).toEqual({ every: "week", interval: 1, starts_on: "2027-01-11", ends_on: null, count: 4 });

        // The second one and those after it move a day and an hour; the first stays.
        expect((await updateShift(s, ctx(), all[1]!.id, { day: "2027-01-19", start: "10:00" }, "following")).changed).toBe(3);
        all = await weeks();
        expect(all.map((v) => [v.day, v.start, v.end])).toEqual([
          ["2027-01-11", "09:00", "13:00"],
          ["2027-01-19", "10:00", "14:00"],
          ["2027-01-26", "10:00", "14:00"],
          ["2027-02-02", "10:00", "14:00"],
        ]);

        // One changed on its own leaves the repeat.
        const alone = await updateShift(s, ctx(), all[0]!.id, { staffId: "ann-a" });
        expect(alone).toMatchObject({ changed: 1, shift: { seriesId: null, staffId: "ann-a" } });
        expect((await updateShift(s, ctx(), all[2]!.id, { note: "Terrace" }, "all")).changed).toBe(3);
        all = await weeks();
        expect(all.map((v) => v.note)).toEqual([null, "Terrace", "Terrace", "Terrace"]);

        // A change for all of them that would double-book someone changes none.
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", day: "2027-02-02", start: "13:00", end: "15:00" }, NOW);
        await expect(updateShift(s, ctx(), all[1]!.id, { staffId: "bob-a" }, "all")).rejects.toThrow(
          "Bob already works on 2027-02-02 from 13:00 to 15:00.",
        );

        expect(await removeShift(s, ctx(), all[2]!.id, "following")).toEqual({ removed: 2 });
        const removal = lastBatch();
        expect((await weeks()).map((v) => v.day)).toEqual(["2027-01-11", "2027-01-19"]);
        // One undo brings both back.
        await undoBatch(s, ctx(), removal);
        expect((await weeks()).map((v) => v.day)).toEqual(["2027-01-11", "2027-01-19", "2027-01-26", "2027-02-02"]);
        expect(await removeShift(s, ctx(), all[1]!.id, "all")).toEqual({ removed: 3 });
        expect((await weeks()).map((v) => v.day)).toEqual(["2027-01-11"]);
      });
    });

    it("copies a week to an empty week and never double-books while doing it", async () => {
      await inB(async (s) => {
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-b", ...input }, NOW);
        await add({
          staffId: "ann-b",
          positionId: "cook-b",
          day: "2027-01-04",
          start: "09:00",
          end: "17:00",
          breakMinutes: 30,
          note: "Open up",
        });
        await add({ day: "2027-01-06", start: "12:00", end: "15:00" });
        await add({ staffId: "bob-b", day: "2027-01-10", start: "22:00", end: "03:00" });
        // Outside the week, and at the other site: neither is copied.
        await add({ staffId: "bob-b", day: "2027-01-03", start: "09:00", end: "10:00" });
        await add({ siteId: "bar-b", staffId: "cy-b", day: "2027-01-05", start: "09:00", end: "10:00" });
        // Ann already works at the bar on the Monday after.
        await add({ siteId: "bar-b", staffId: "ann-b", day: "2027-01-11", start: "10:00", end: "12:00" });

        const week = { siteId: "main-b", from: "2027-01-04", to: "2027-01-11" };
        expect(await copyWeek(s, ctx(), week, NOW)).toEqual({ copied: 3, open: 1 });
        const copy = await listShifts(s, { from: "2027-01-11", to: "2027-01-17", siteId: "main-b" });
        expect(copy.map((v) => [v.day, v.start, v.end, v.staffId, v.positionId, v.breakMin, v.note, v.state, v.seriesId])).toEqual([
          ["2027-01-11", "09:00", "17:00", null, "cook-b", 30, "Open up", "never", null],
          ["2027-01-13", "12:00", "15:00", null, null, 0, null, "never", null],
          ["2027-01-17", "22:00", "03:00", "bob-b", null, 0, null, "never", null],
        ]);
        await expect(copyWeek(s, ctx(), week, NOW)).rejects.toThrow("That week already has shifts at this site. Choose an empty week.");
        await expect(copyWeek(s, ctx(), { ...week, to: "2027-01-04" }, NOW)).rejects.toThrow("Choose another week to copy to.");
        await expect(copyWeek(s, ctx(), { ...week, siteId: null }, NOW)).rejects.toThrow("Choose the site.");
        await expect(copyWeek(s, ctx(), { ...week, to: "next" }, NOW)).rejects.toThrow("Use a date like 2027-01-31.");
        // An empty week copies as nothing.
        expect(await copyWeek(s, ctx(), { siteId: "main-b", from: "2027-03-01", to: "2027-03-08" }, NOW)).toEqual({ copied: 0, open: 0 });
      });
    });
  });
}
