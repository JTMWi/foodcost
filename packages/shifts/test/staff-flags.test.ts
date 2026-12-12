import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, askForShift, getShift, myNotices, myRoster, publish, updateShift } from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* What staff see of an open-ended shift and of a shift that is not open for requests. 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`open-ended and unavailable shifts on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const week = { siteId: "main-a", from: "2027-01-04", to: "2027-01-10" };
    const ids: Record<string, string> = {};

    it("tells staff when an open-ended shift starts, never when it ends", async () => {
      await inA(async (s) => {
        const add = async (key: string, input: object) =>
          (ids[key] = (
            await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-05", start: "17:00", end: "23:30", ...input }, NOW)
          ).shift.id);
        await add("ann", { staffId: "ann-a", hideEnd: true });
        await add("bob", { staffId: "bob-a", start: "09:00", end: "13:00" });
        await add("open", { start: "12:00", end: "15:00" });
        await add("closed", { start: "14:00", end: "16:00", available: false });
        // A draft change to the flag is not told until it is published: staff see the old end.
        await publish(s, week, { userId: "u1" }, NOW);
        const mine = await myRoster(s, "ann-a", { ...week, today: "2027-01-04" });
        expect(mine.shifts).toHaveLength(1);
        expect(mine.shifts[0]).toMatchObject({ startMin: 1020, endMin: 1020, hideEnd: true });
        // The planners still have the real end.
        expect(await getShift(s, ids.ann!)).toMatchObject({ endMin: 1410, end: "23:30", hideEnd: true });
        // A colleague's shift that shows its end is untouched.
        expect(mine.colleagues[0]).toMatchObject({ endMin: 780, hideEnd: false });
        const notices = await myNotices(s, "ann-a");
        expect(notices[0]!.changes[0]!.after).toMatchObject({ startMin: 1020, endMin: 1020, hideEnd: true });
      });
    });

    it("tells staff of a change to the flag only after the publish", async () => {
      await inA(async (s) => {
        await updateShift(s, ctx(), ids.ann!, { hideEnd: false });
        expect((await myRoster(s, "ann-a", { ...week, today: "2027-01-04" })).shifts[0]).toMatchObject({ endMin: 1020, hideEnd: true });
        expect(await getShift(s, ids.ann!)).toMatchObject({ state: "changed" });
        await publish(s, week, { userId: "u1" }, NOW + 1);
        expect((await myRoster(s, "ann-a", { ...week, today: "2027-01-04" })).shifts[0]).toMatchObject({ endMin: 1410, hideEnd: false });
      });
    });

    it("leaves a shift that is not available out of what staff can ask for", async () => {
      await inA(async (s) => {
        const mine = await myRoster(s, "ann-a", { ...week, today: "2027-01-04" });
        expect(mine.open.map((x) => x.id).sort()).toEqual([ids.open!]);
        await expect(askForShift(s, ctx(), "ann-a", ids.closed, { today: "2027-01-04", now: NOW })).rejects.toThrow(
          "That shift isn't open for requests. Ask your manager.",
        );
        expect(await askForShift(s, ctx(), "ann-a", ids.open, { today: "2027-01-04", now: NOW })).toMatchObject({ status: "asked" });
      });
    });
  });
}
