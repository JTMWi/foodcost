import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addAvailability,
  addShift,
  appliesOn,
  inTheWay,
  listAvailability,
  marksBetween,
  marksOf,
  removeAvailability,
  type AvailabilityView,
} from "../src/index.ts";
import { ctx, lastBatch, NOW, world } from "./setup.ts";

/* When people say they can or can't work. 4 January 2027 is a Monday (weekday 0). */
const entry = (over: Partial<AvailabilityView>): AvailabilityView => ({
  id: "x",
  staffId: "ann",
  kind: "unavailable",
  day: null,
  weekday: null,
  startsOn: null,
  endsOn: null,
  start: null,
  end: null,
  startMin: null,
  endMin: null,
  note: null,
  ...over,
});

describe("which days an entry is about", () => {
  it("is one day, or a weekday between its first and last day", () => {
    expect(appliesOn(entry({ day: "2027-01-05" }), "2027-01-05")).toBe(true);
    expect(appliesOn(entry({ day: "2027-01-05" }), "2027-01-12")).toBe(false);
    const tuesdays = entry({ weekday: 1, startsOn: "2027-01-06", endsOn: "2027-01-19" });
    // Tuesdays are 5, 12, 19 and 26 January: the 5th is before the first day, the 26th after the last.
    expect(["2027-01-05", "2027-01-12", "2027-01-19", "2027-01-26", "2027-01-13"].map((d) => appliesOn(tuesdays, d))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(appliesOn(entry({ weekday: 6 }), "2031-06-08")).toBe(true); // a Sunday, years on
  });

  it("gives one mark per entry and day", () => {
    const marks = marksOf(
      [entry({ weekday: 0, startMin: 540, endMin: 720, note: "school" }), entry({ staffId: "bob", kind: "available", day: "2027-01-11" })],
      "2027-01-04",
      "2027-01-11",
    );
    expect(marks).toEqual([
      { staffId: "ann", day: "2027-01-04", kind: "unavailable", startMin: 540, endMin: 720, note: "school" },
      { staffId: "ann", day: "2027-01-11", kind: "unavailable", startMin: 540, endMin: 720, note: "school" },
      { staffId: "bob", day: "2027-01-11", kind: "available", startMin: null, endMin: null, note: null },
    ]);
  });

  it("is in the way of a shift only when it says can't and the times overlap", () => {
    const shift = { startMin: 600, endMin: 840 }; // 10:00 to 14:00
    expect(inTheWay({ kind: "unavailable", startMin: null, endMin: null }, shift)).toBe(true);
    expect(inTheWay({ kind: "available", startMin: null, endMin: null }, shift)).toBe(false);
    expect(inTheWay({ kind: "unavailable", startMin: 540, endMin: 600 }, shift)).toBe(false); // ends as the shift starts
    expect(inTheWay({ kind: "unavailable", startMin: 540, endMin: 601 }, shift)).toBe(true);
    expect(inTheWay({ kind: "unavailable", startMin: 840, endMin: 900 }, shift)).toBe(false);
  });
});

for (const target of TARGETS) {
  describe(`availability on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    let mondays = "";

    it("keeps a weekly entry and a single day, sorted weekly first", async () => {
      await withCompany(db, "a", async (s) => {
        const day = await addAvailability(s, ctx(), "ann-a", { kind: "available", day: "2027-01-09", note: " can do a double " }, NOW);
        const weekly = await addAvailability(
          s,
          ctx(),
          "ann-a",
          { kind: "unavailable", weekday: 0, startsOn: "2027-01-01", start: "22:00", end: "02:00" },
          NOW,
        );
        mondays = weekly.id;
        expect(weekly).toMatchObject({
          staffId: "ann-a",
          day: null,
          weekday: 0,
          startsOn: "2027-01-01",
          endsOn: null,
          startMin: 1320,
          endMin: 1560,
        });
        expect(weekly.start).toBe("22:00");
        expect(day).toMatchObject({ day: "2027-01-09", weekday: null, start: null, end: null, note: "can do a double" });
        await addAvailability(s, ctx(), "bob-a", { kind: "unavailable", day: "2027-01-05" }, NOW);
        expect((await listAvailability(s)).map((a) => [a.staffId, a.day ?? a.weekday])).toEqual([
          ["ann-a", 0],
          ["ann-a", "2027-01-09"],
          ["bob-a", "2027-01-05"],
        ]);
        expect((await listAvailability(s, { staffId: "bob-a" })).length).toBe(1);
        expect((await marksBetween(s, "2027-01-04", "2027-01-11")).map((m) => `${m.staffId} ${m.day} ${m.kind}`)).toEqual([
          "ann-a 2027-01-04 unavailable",
          "bob-a 2027-01-05 unavailable",
          "ann-a 2027-01-09 available",
          "ann-a 2027-01-11 unavailable",
        ]);
      });
      await withCompany(db, "b", async (s) => expect(await listAvailability(s)).toEqual([]));
    });

    it("says what is wrong with an entry", async () => {
      const bad = async (staffId: string, input: Record<string, unknown>) =>
        withCompany(db, "a", (s) => addAvailability(s, ctx(), staffId, input, NOW)).then(
          () => "saved",
          (e: { field?: string }) => e.field,
        );
      expect(await bad("gone-a", { kind: "unavailable", day: "2027-01-05" })).toBe("staffId");
      expect(await bad("ann-b", { kind: "unavailable", day: "2027-01-05" })).toBe("staffId");
      expect(await bad("ann-a", { kind: "maybe", day: "2027-01-05" })).toBe("kind");
      expect(await bad("ann-a", { kind: "unavailable" })).toBe("day");
      expect(await bad("ann-a", { kind: "unavailable", weekday: 7 })).toBe("day");
      expect(await bad("ann-a", { kind: "unavailable", day: "2027-01-05", weekday: 1 })).toBe("weekday");
      expect(await bad("ann-a", { kind: "unavailable", day: "5 January" })).toBe("day");
      expect(await bad("ann-a", { kind: "unavailable", weekday: 1, startsOn: "2027-02-01", endsOn: "2027-01-01" })).toBe("endsOn");
      expect(await bad("ann-a", { kind: "unavailable", day: "2027-01-05", start: "09:00" })).toBe("end");
      expect(await bad("ann-a", { kind: "unavailable", day: "2027-01-05", note: "x".repeat(201) })).toBe("note");
    });

    it("blocks nothing: a shift can still be planned then", async () => {
      await withCompany(db, "a", async (s) => {
        const made = await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", day: "2027-01-05", start: "09:00", end: "12:00" }, NOW);
        expect(made.shift.staffId).toBe("bob-a");
      });
    });

    it("deletes an entry, one's own only, and puts it back on undo", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(removeAvailability(s, ctx(), mondays, { staffId: "bob-a" })).rejects.toThrow("already deleted");
        await removeAvailability(s, ctx(), mondays, { staffId: "ann-a" });
        const batch = lastBatch();
        expect((await listAvailability(s, { staffId: "ann-a" })).map((a) => a.day)).toEqual(["2027-01-09"]);
        await expect(removeAvailability(s, ctx(), mondays)).rejects.toThrow("already deleted");
        await undoBatch(s, ctx(), batch);
        expect((await listAvailability(s, { staffId: "ann-a" })).map((a) => a.id)).toContain(mondays);
      });
    });
  });
}
