import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  getShift,
  listShifts,
  pendingChanges,
  publish,
  removeShift,
  restoreShift,
  toldShifts,
  updateShift,
  type PublishedPayload,
} from "../src/index.ts";
import { ctx, lastBatch, NOW, world } from "./setup.ts";

/* Publishing: what staff are told, and the record of it (ADR 0019). 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`publishing on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const week = { siteId: "main-a", from: "2027-01-04", to: "2027-01-10" };
    const by = { userId: "u1" };
    const events = () =>
      withCompany(db, "a", async (s) =>
        (
          await s
            .selectFrom("events")
            .select(["id", "site_id", "user_id", "type", "business_date", "payload", "at"])
            .where("type", "=", "roster.published")
            .orderBy("seq")
            .execute()
        ).map((e) => ({ ...e, at: Number(e.at), payload: JSON.parse(e.payload) as PublishedPayload })),
      );
    let ann = "";
    let open = "";
    let bar = "";

    it("tells nobody anything until the roster is published", async () => {
      await withCompany(db, "a", async (s) => {
        ann = (await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: "2027-01-04", start: "18:00", end: "23:00" }, NOW)).shift
          .id;
        open = (await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-05", start: "09:00", end: "12:00" }, NOW)).shift.id;
        bar = (await addShift(s, ctx(), { siteId: "bar-a", staffId: "bob-a", day: "2027-01-04", start: "10:00", end: "14:00" }, NOW)).shift
          .id;
        expect(await toldShifts(s, { from: "2027-01-01", to: "2027-01-31" })).toEqual([]);
        expect((await pendingChanges(s, week)).map((c) => [c.kind, c.shift.id])).toEqual([
          ["new", ann],
          ["new", open],
        ]);
      });
      expect(await events()).toEqual([]);
    });

    it("publishes one site's days and keeps what was told", async () => {
      const told = {
        siteId: "main-a",
        positionId: null,
        staffId: "ann-a",
        day: "2027-01-04",
        startMin: 1080,
        endMin: 1380,
        breakMin: 0,
        note: null,
        hideEnd: false,
        available: true,
      };
      const done = await withCompany(db, "a", async (s) => {
        const result = await publish(s, week, by, NOW + 1000);
        expect(result).toEqual({ eventId: result.eventId, new: 2, changed: 0, removed: 0, staffIds: ["ann-a"] });
        expect(await getShift(s, ann)).toMatchObject({ state: "same", told });
        expect((await getShift(s, open)).state).toBe("same");
        // The bar was not published.
        expect((await getShift(s, bar)).state).toBe("never");
        expect(await pendingChanges(s, week)).toEqual([]);
        expect(await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "ann-a" })).toEqual([{ id: ann, ...told }]);
        expect(await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "bob-a" })).toEqual([]);
        expect((await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", siteId: "main-a" })).map((t) => t.id)).toEqual([ann, open]);
        expect(await toldShifts(s, { from: "2027-01-05", to: "2027-01-05", siteId: "bar-a" })).toEqual([]);
        return result;
      });
      const all = await events();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ id: done.eventId, site_id: "main-a", user_id: "u1", business_date: "2027-01-04", at: NOW + 1000 });
      expect(all[0]!.payload).toEqual({
        ...week,
        changes: [
          { shiftId: ann, kind: "new", before: null, after: told },
          { shiftId: open, kind: "new", before: null, after: { ...told, staffId: null, day: "2027-01-05", startMin: 540, endMin: 720 } },
        ],
      });
    });

    it("writes nothing when nothing changed", async () => {
      expect(await withCompany(db, "a", (s) => publish(s, week, by, NOW))).toEqual({
        eventId: null,
        new: 0,
        changed: 0,
        removed: 0,
        staffIds: [],
      });
      expect(await events()).toHaveLength(1);
    });

    it("keeps telling staff the published shift while a change waits", async () => {
      let edit = "";
      await withCompany(db, "a", async (s) => {
        const { shift } = await updateShift(s, ctx(), ann, { staffId: "bob-a", start: "19:00", end: "23:00" });
        edit = lastBatch();
        expect(shift).toMatchObject({ state: "changed", staffId: "bob-a", startMin: 1140, told: { staffId: "ann-a", startMin: 1080 } });
        expect((await pendingChanges(s, week)).map((c) => [c.kind, c.shift.id])).toEqual([["changed", ann]]);
        // Ann still sees her shift; Bob sees nothing yet.
        expect((await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "ann-a" })).map((t) => [t.id, t.startMin])).toEqual([
          [ann, 1080],
        ]);
        expect(await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "bob-a" })).toEqual([]);
        // Changing it back is no change at all.
        await updateShift(s, ctx(), ann, { staffId: "ann-a", start: "18:00", end: "23:00" });
        expect((await getShift(s, ann)).state).toBe("same");
        const back = lastBatch();
        await undoBatch(s, ctx(), back);
        expect((await getShift(s, ann)).state).toBe("changed");

        // Both the person who lost the shift and the one who got it have something to see.
        const result = await publish(s, week, by, NOW + 2000);
        expect(result).toMatchObject({ new: 0, changed: 1, removed: 0, staffIds: ["ann-a", "bob-a"] });
        expect(await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "ann-a" })).toEqual([]);
        expect((await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "bob-a" })).map((t) => [t.id, t.startMin])).toEqual([
          [ann, 1140],
        ]);
      });
      const last = (await events()).at(-1)!;
      expect(last.payload.changes).toEqual([
        {
          shiftId: ann,
          kind: "changed",
          before: expect.objectContaining({ staffId: "ann-a", startMin: 1080 }),
          after: expect.objectContaining({ staffId: "bob-a", startMin: 1140 }),
        },
      ]);
      // What staff were told can't be taken back with undo: it takes a new change and a new publish.
      await expect(withCompany(db, "a", (s) => undoBatch(s, ctx(), edit))).rejects.toThrow(/was changed again after this edit/);
      expect(await withCompany(db, "a", (s) => getShift(s, ann))).toMatchObject({ state: "same", staffId: "bob-a" });
    });

    it("keeps a shift staff know until they are told it is gone", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await removeShift(s, ctx(), ann)).toEqual({ removed: 1 });
        expect(await getShift(s, ann)).toMatchObject({ state: "removed", staffId: "bob-a" });
        expect((await listShifts(s, { from: "2027-01-04", to: "2027-01-04", siteId: "main-a" })).map((v) => v.id)).toEqual([ann]);
        expect((await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "bob-a" })).map((t) => t.id)).toEqual([ann]);
        await expect(updateShift(s, ctx(), ann, { note: "x" })).rejects.toThrow("That shift was taken off the roster. Put it back first.");
        // Taking it off twice is once.
        expect(await removeShift(s, ctx(), ann)).toEqual({ removed: 0 });

        // The time is free again, and putting the shift back is refused while someone else's plan fills it.
        const other = await addShift(
          s,
          ctx(),
          { siteId: "main-a", staffId: "bob-a", day: "2027-01-04", start: "20:00", end: "22:00" },
          NOW,
        );
        await expect(restoreShift(s, ctx(), ann)).rejects.toThrow("Bob already works on 2027-01-04 from 20:00 to 22:00.");
        await removeShift(s, ctx(), other.shift.id);
        expect((await restoreShift(s, ctx(), ann)).state).toBe("same");
        expect((await restoreShift(s, ctx(), ann)).state).toBe("same");
        expect(await pendingChanges(s, week)).toEqual([]);

        await removeShift(s, ctx(), ann);
        expect((await pendingChanges(s, week)).map((c) => c.kind)).toEqual(["removed"]);
        expect(await publish(s, week, by, NOW + 3000)).toMatchObject({ new: 0, changed: 0, removed: 1, staffIds: ["bob-a"] });
        await expect(getShift(s, ann)).rejects.toThrow("That shift isn't on the roster any more.");
        expect(await toldShifts(s, { from: "2027-01-04", to: "2027-01-10", staffId: "bob-a" })).toEqual([]);
        await expect(restoreShift(s, ctx(), ann)).rejects.toThrow("That shift isn't on the roster any more.");
      });
      const last = (await events()).at(-1)!;
      expect(last.payload.changes).toEqual([
        { shiftId: ann, kind: "removed", before: expect.objectContaining({ staffId: "bob-a", startMin: 1140 }), after: null },
      ]);
    });

    it("publishes only the days and the site asked for", async () => {
      await withCompany(db, "a", async (s) => {
        const later = await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-12", start: "09:00", end: "12:00" }, NOW);
        await updateShift(s, ctx(), open, { day: "2027-01-06" });
        expect(await publish(s, week, by, NOW + 4000)).toMatchObject({ new: 0, changed: 1, removed: 0, staffIds: [] });
        expect((await getShift(s, later.shift.id)).state).toBe("never");
        expect((await getShift(s, bar)).state).toBe("never");
        // A shift moved out of the days asked for is published with the days it moved to.
        await updateShift(s, ctx(), open, { day: "2027-01-13" });
        expect(await publish(s, week, by, NOW + 5000)).toMatchObject({ eventId: null });
        expect((await toldShifts(s, { from: "2027-01-04", to: "2027-01-10" })).map((t) => [t.id, t.day])).toEqual([[open, "2027-01-06"]]);
        expect(await publish(s, { ...week, from: "2027-01-11", to: "2027-01-17" }, by, NOW + 6000)).toMatchObject({ new: 1, changed: 1 });
        expect(await toldShifts(s, { from: "2027-01-04", to: "2027-01-10" })).toEqual([]);
      });
    });

    it("refuses a publish that names no site or no days", async () => {
      await withCompany(db, "a", async (s) => {
        await expect(publish(s, { ...week, siteId: "" }, by)).rejects.toThrow("Choose the site.");
        await expect(publish(s, { ...week, siteId: "main-b" }, by)).rejects.toThrow("That site isn't in the list any more. Choose again.");
        await expect(publish(s, { ...week, to: "2027-01-03" }, by)).rejects.toThrow("The last day can't be before the first.");
        await expect(publish(s, { ...week, from: undefined }, by)).rejects.toThrow("Use a date like 2027-01-31.");
      });
    });

    it("keeps each business's record to itself", async () => {
      const mine = await events();
      expect(mine).toHaveLength(5);
      expect(mine.map((e) => e.at)).toEqual([NOW + 1000, NOW + 2000, NOW + 3000, NOW + 4000, NOW + 6000]);
      expect(await withCompany(db, "b", (s) => s.selectFrom("events").select("id").execute())).toEqual([]);
      expect(await withCompany(db, "b", (s) => toldShifts(s, { from: "2027-01-01", to: "2027-12-31" }))).toEqual([]);
    });
  });
}
