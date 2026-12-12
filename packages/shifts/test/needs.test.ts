import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listBatches, undoBatch, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, listNeeds, removeShift, setNeeds, shortDays, shortOf } from "../src/index.ts";
import { ctx, lastBatch, NOW, world } from "./setup.ts";

/* Staffing needs and the days that are short. 4 January 2027 is a Monday, the 8th a Friday. */
describe("a day that is short", () => {
  const needs = [
    { positionId: "cook", weekday: 0, count: 2 },
    { positionId: "server", weekday: 4, count: 1 },
  ];
  const shift = (day: string, staff: string | null, position: string | null = "cook", removed = 0) => ({
    day,
    staff_id: staff,
    position_id: position,
    removed,
  });
  it("has fewer people planned in a position than it needs", () => {
    const shifts = [
      shift("2027-01-04", "ann"),
      // Not people yet, not coming any more, or doing something else.
      shift("2027-01-04", null),
      shift("2027-01-04", "bob", "cook", 1),
      shift("2027-01-04", "cy", "server"),
      shift("2027-01-04", "dee", null),
      // Two cooks the Monday after: enough.
      shift("2027-01-11", "ann"),
      shift("2027-01-11", "bob"),
    ];
    expect(shortOf(needs, shifts, "2027-01-04", "2027-01-11")).toEqual([
      { day: "2027-01-04", positionId: "cook", needed: 2, planned: 1 },
      { day: "2027-01-08", positionId: "server", needed: 1, planned: 0 },
    ]);
  });
  it("counts a person once, however many shifts they have that day", () => {
    const split = [shift("2027-01-04", "ann"), shift("2027-01-04", "ann")];
    expect(shortOf(needs, split, "2027-01-04", "2027-01-04")).toEqual([{ day: "2027-01-04", positionId: "cook", needed: 2, planned: 1 }]);
  });
  it("is never short without needs, or on a day that needs nobody", () => {
    expect(shortOf([], [], "2027-01-04", "2027-01-10")).toEqual([]);
    expect(shortOf(needs, [], "2027-01-05", "2027-01-07")).toEqual([]);
  });
});

for (const target of TARGETS) {
  describe(`staffing needs on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());

    it("keeps the needs of a site and writes only what changed", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await listNeeds(s, "main-a")).toEqual([]);
        const first = await setNeeds(
          s,
          ctx(),
          {
            siteId: "main-a",
            needs: [
              { positionId: "cook-a", weekday: 0, count: 2 },
              { positionId: "server-a", weekday: 4, count: 1 },
              // Nobody needed: not kept.
              { positionId: "cook-a", weekday: 5, count: 0 },
            ],
          },
          NOW,
        );
        expect(first).toEqual([
          { positionId: "cook-a", weekday: 0, count: 2 },
          { positionId: "server-a", weekday: 4, count: 1 },
        ]);
        // Another site has its own.
        expect(await listNeeds(s, "bar-a")).toEqual([]);

        // One more cook on Monday, no server on Friday any more, the same again on Saturday: two rows written.
        const next = await setNeeds(s, ctx(), { siteId: "main-a", needs: [{ positionId: "cook-a", weekday: 0, count: 3 }] }, NOW);
        const change = lastBatch();
        expect(next).toEqual([{ positionId: "cook-a", weekday: 0, count: 3 }]);
        expect((await listBatches(s, { limit: 1 }))[0]).toMatchObject({ batchId: change, changes: 2 });
        // The same list again writes nothing.
        await setNeeds(s, ctx(), { siteId: "main-a", needs: next }, NOW);
        expect((await listBatches(s, { limit: 1 }))[0]!.batchId).toBe(change);
        await undoBatch(s, ctx(), change);
        expect(await listNeeds(s, "main-a")).toEqual(first);
      });
      expect(await withCompany(db, "b", (s) => listNeeds(s, "main-a"))).toEqual([]);
    });

    it("refuses needs that make no sense", async () => {
      await withCompany(db, "a", async (s) => {
        const set = (needs: unknown, siteId: unknown = "main-a") => setNeeds(s, ctx(), { siteId, needs }, NOW);
        await expect(set([], "")).rejects.toThrow("Choose the site.");
        await expect(set([], "closed-a")).rejects.toThrow("That site isn't in the list any more. Choose again.");
        await expect(set([], "main-b")).rejects.toThrow("That site isn't in the list any more. Choose again.");
        await expect(set("many")).rejects.toThrow("Send the needs as a list.");
        await expect(set([{ positionId: "old-a", weekday: 0, count: 1 }])).rejects.toThrow(
          "That position isn't in the list any more. Open the screen again.",
        );
        await expect(set([{ positionId: "cook-a", weekday: 7, count: 1 }])).rejects.toThrow(
          "A weekday is a number from 0 (Monday) to 6 (Sunday).",
        );
        await expect(set([{ positionId: "cook-a", weekday: 0, count: 1.5 }])).rejects.toThrow(
          "Give the number of people as a whole number from 0 to 99.",
        );
        await expect(set([{ positionId: "cook-a", weekday: 0, count: 100 }])).rejects.toThrow(
          "Give the number of people as a whole number from 0 to 99.",
        );
        await expect(set([{ positionId: "cook-a", weekday: 0, count: -1 }])).rejects.toThrow(
          "Give the number of people as a whole number from 0 to 99.",
        );
      });
    });

    it("marks the days of the roster that are short", async () => {
      await withCompany(db, "a", async (s) => {
        // Two cooks on Mondays, one server on Fridays (from the test before).
        const week = { siteId: "main-a", from: "2027-01-04", to: "2027-01-10" };
        expect(await shortDays(s, week)).toEqual([
          { day: "2027-01-04", positionId: "cook-a", needed: 2, planned: 0 },
          { day: "2027-01-08", positionId: "server-a", needed: 1, planned: 0 },
        ]);
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-a", start: "09:00", end: "17:00", ...input }, NOW);
        await add({ day: "2027-01-04", staffId: "ann-a", positionId: "cook-a" });
        const bob = await add({ day: "2027-01-04", staffId: "bob-a", positionId: "cook-a" });
        await add({ day: "2027-01-08", positionId: "server-a" });
        // A cook at the bar doesn't help the main site.
        await addShift(
          s,
          ctx(),
          { siteId: "bar-a", day: "2027-01-08", start: "09:00", end: "17:00", staffId: "cy-a", positionId: "server-a" },
          NOW,
        );
        expect(await shortDays(s, week)).toEqual([{ day: "2027-01-08", positionId: "server-a", needed: 1, planned: 0 }]);
        await removeShift(s, ctx(), bob.shift.id);
        expect((await shortDays(s, week))[0]).toEqual({ day: "2027-01-04", positionId: "cook-a", needed: 2, planned: 1 });
        expect(await shortDays(s, { ...week, siteId: "bar-a" })).toEqual([]);
      });
    });
  });
}
