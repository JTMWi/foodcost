import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  answerRequest,
  askForShift,
  askTimeOff,
  getShift,
  myNotices,
  markSeen,
  myRoster,
  openRequests,
  pendingChanges,
  publish,
  publishes,
  removeShift,
  staffOfUser,
  updateShift,
  withdrawRequest,
} from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* What a person sees and does for themselves, and the notices of a publish. 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`my roster on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      await admin.kysely.updateTable("staff").set({ user_id: "u-ann" }).where("id", "=", "ann-a").execute();
      await admin.kysely.updateTable("staff").set({ user_id: "u-gone" }).where("id", "=", "gone-a").execute();
      await admin.kysely
        .insertInto("staff_positions")
        .values([
          { id: "sp1", company_id: "a", staff_id: "ann-a", position_id: "cook-a" },
          { id: "sp2", company_id: "a", staff_id: "cy-a", position_id: "cook-a" },
        ])
        .execute();
    }, 60_000);
    afterAll(async () => close());
    const week = { from: "2027-01-04", to: "2027-01-10" };
    const days = { ...week, today: "2027-01-04" };
    const by = { userId: "u1" };
    const ids: Record<string, string> = {};
    let first = "";

    it("finds the person behind a login", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await staffOfUser(s, "u-ann")).toEqual({ id: "ann-a", name: "Ann" });
        expect(await staffOfUser(s, "u-gone")).toBeNull();
        expect(await staffOfUser(s, "u-nobody")).toBeNull();
      });
      await withCompany(db, "b", async (s) => expect(await staffOfUser(s, "u-ann")).toBeNull());
    });

    it("shows only what was published", async () => {
      await withCompany(db, "a", async (s) => {
        const add = async (key: string, input: Record<string, unknown>) =>
          (ids[key] = (await addShift(s, ctx(), { start: "09:00", end: "13:00", ...input }, NOW)).shift.id);
        await add("ann", { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: "2027-01-04" });
        await add("bob", { siteId: "main-a", staffId: "bob-a", day: "2027-01-04", start: "14:00", end: "18:00" });
        await add("barBob", { siteId: "bar-a", staffId: "bob-a", day: "2027-01-05" });
        await add("openCook", { siteId: "main-a", positionId: "cook-a", day: "2027-01-06" });
        await add("openServer", { siteId: "main-a", positionId: "server-a", day: "2027-01-06", start: "14:00", end: "18:00" });
        await add("openAny", { siteId: "bar-a", day: "2027-01-04", start: "20:00", end: "23:00" });
        expect(await myRoster(s, "ann-a", days)).toEqual({
          shifts: [],
          colleagues: [],
          open: [],
          requests: [],
          names: { staff: {}, positions: {}, sites: {} },
        });
        first = (await publish(s, { siteId: "main-a", ...week }, by, NOW)).eventId!;
        await publish(s, { siteId: "bar-a", ...week }, by, NOW + 1);
        // A draft change after publishing: Ann still sees 09:00.
        await updateShift(s, ctx(), ids.ann!, { start: "10:00" });
        const mine = await myRoster(s, "ann-a", days);
        expect(mine.shifts.map((x) => [x.id, x.startMin])).toEqual([[ids.ann, 540]]);
        // Bob at the main site is a colleague; Bob at the bar isn't, because Ann doesn't work there.
        expect(mine.colleagues.map((x) => x.id)).toEqual([ids.bob]);
        expect(mine.open.map((x) => x.id).sort()).toEqual([ids.openAny, ids.openCook, ids.openServer].sort());
        expect(mine.names).toEqual({
          staff: { "bob-a": "Bob" },
          positions: { "cook-a": "cook", "server-a": "server" },
          sites: { "main-a": "main", "bar-a": "bar" },
        });
      });
    });

    it("hides colleagues where the site says so, and open shifts that are past", async () => {
      await admin.kysely.updateTable("sites").set({ staff_see_colleagues: 0 }).where("id", "=", "main-a").execute();
      await withCompany(db, "a", async (s) => {
        const mine = await myRoster(s, "ann-a", { ...week, today: "2027-01-05" });
        expect(mine.colleagues).toEqual([]);
        expect(mine.names.staff).toEqual({});
        // The bar's open shift was on the 4th.
        expect(mine.open.map((x) => x.id).sort()).toEqual([ids.openCook, ids.openServer].sort());
        // Bob works at both sites; the bar still shows colleagues, but nobody else works there this week.
        expect((await myRoster(s, "bob-a", days)).shifts.length).toBe(2);
      });
      await admin.kysely.updateTable("sites").set({ staff_see_colleagues: 1 }).where("id", "=", "main-a").execute();
    });

    it("lets someone ask for an open shift they can do", async () => {
      await withCompany(db, "a", async (s) => {
        let at = NOW;
        const ask = (staffId: string, key: string, today = "2027-01-04") => askForShift(s, ctx(), staffId, ids[key], { today, now: at++ });
        await expect(ask("ann-a", "openServer")).rejects.toThrow(
          "This shift is for the position server, which isn't one of yours. Ask your manager.",
        );
        await expect(ask("ann-a", "bob")).rejects.toThrow("no longer open");
        await expect(ask("ann-a", "nothing")).rejects.toThrow("no longer open");
        await expect(ask("ann-a", "openAny", "2027-01-05")).rejects.toThrow("in the past");
        const r = await ask("ann-a", "openCook");
        expect(r).toMatchObject({ shiftId: ids.openCook, status: "asked" });
        // Asking twice is once.
        expect((await ask("ann-a", "openCook")).id).toBe(r.id);
        await ask("cy-a", "openCook");
        // Bob works 14:00 to 18:00 on the 4th at the main site, so the bar's evening shift is free for him.
        await ask("bob-a", "openAny");
        expect((await myRoster(s, "ann-a", days)).requests).toEqual([{ id: r.id, shiftId: ids.openCook, status: "asked" }]);
        expect((await openRequests(s)).map((q) => [q.staffId, q.shiftId])).toEqual([
          ["ann-a", ids.openCook],
          ["cy-a", ids.openCook],
          ["bob-a", ids.openAny],
        ]);
        expect((await openRequests(s, [ids.openAny!])).length).toBe(1);
        expect(await openRequests(s, [])).toEqual([]);
      });
    });

    it("refuses a request for a time the person already works or is off", async () => {
      await withCompany(db, "a", async (s) => {
        const clash = (await addShift(s, ctx(), { siteId: "bar-a", day: "2027-01-04", start: "12:00", end: "15:00" }, NOW)).shift.id;
        const off = (await addShift(s, ctx(), { siteId: "bar-a", day: "2027-01-08", start: "12:00", end: "15:00" }, NOW)).shift.id;
        await publish(s, { siteId: "bar-a", ...week }, by, NOW + 2);
        // Ann's own shift is 10:00 to 13:00 on the planners' roster.
        await expect(askForShift(s, ctx(), "ann-a", clash, { today: "2027-01-04" })).rejects.toMatchObject({ field: "staffId" });
        await askTimeOff(s, ctx(), "ann-a", { from: "2027-01-08" }, { approved: true, now: NOW });
        await expect(askForShift(s, ctx(), "ann-a", off, { today: "2027-01-04" })).rejects.toThrow("approved time off");
        await removeShift(s, ctx(), clash);
        await removeShift(s, ctx(), off);
        await publish(s, { siteId: "bar-a", ...week }, by, NOW + 3);
      });
    });

    it("takes a request back, one's own only", async () => {
      await withCompany(db, "a", async (s) => {
        const bob = (await openRequests(s, [ids.openAny!]))[0]!;
        await expect(withdrawRequest(s, ctx(), bob.id, { staffId: "ann-a" })).rejects.toThrow("already taken back");
        await withdrawRequest(s, ctx(), bob.id, { staffId: "bob-a" });
        expect(await openRequests(s, [ids.openAny!])).toEqual([]);
      });
    });

    it("gives the shift to the one a planner says yes to, as a change still to publish", async () => {
      await withCompany(db, "a", async (s) => {
        const [ann, cy] = await openRequests(s, [ids.openCook!]);
        await expect(answerRequest(s, ctx(), ann!.id, {}, NOW)).rejects.toThrow("yes or no");
        expect(await answerRequest(s, ctx(), cy!.id, { accept: true }, NOW + 9)).toEqual({ accepted: true, shiftId: ids.openCook });
        expect((await getShift(s, ids.openCook!)).staffId).toBe("cy-a");
        const rows = await s
          .selectFrom("shift_requests")
          .select(["staff_id", "status", "decided_at"])
          .where("shift_id", "=", ids.openCook!)
          .execute();
        expect(rows.map((r) => [r.staff_id, r.status, Number(r.decided_at)]).sort()).toEqual([
          ["ann-a", "refused", NOW + 9],
          ["cy-a", "accepted", NOW + 9],
        ]);
        // Staff still see it as open until it is published, and Ann sees her answer.
        const mine = await myRoster(s, "ann-a", days);
        expect(mine.open.map((x) => x.id)).toContain(ids.openCook);
        expect(mine.requests).toEqual([{ id: ann!.id, shiftId: ids.openCook, status: "refused" }]);
        expect((await pendingChanges(s, { siteId: "main-a", ...week })).map((c) => c.shift.id).sort()).toEqual(
          [ids.ann, ids.openCook].sort(),
        );
        await expect(answerRequest(s, ctx(), ann!.id, { accept: true }, NOW)).rejects.toThrow("already answered");
        await expect(withdrawRequest(s, ctx(), ann!.id, { staffId: "ann-a" })).rejects.toThrow("already answered");
        await expect(askForShift(s, ctx(), "ann-a", ids.openCook, { today: "2027-01-04" })).rejects.toThrow("no longer open");
      });
    });

    it("answers no to one request and leaves the shift open", async () => {
      await withCompany(db, "a", async (s) => {
        const r = await askForShift(s, ctx(), "bob-a", ids.openAny, { today: "2027-01-04", now: NOW });
        expect(await answerRequest(s, ctx(), r.id, { accept: false }, NOW)).toEqual({ accepted: false, shiftId: ids.openAny });
        expect((await getShift(s, ids.openAny!)).staffId).toBeNull();
        await expect(askForShift(s, ctx(), "bob-a", ids.openAny, { today: "2027-01-04" })).rejects.toThrow("already answered no");
      });
    });

    it("tells each person what a publish changed for them, and keeps who has seen it", async () => {
      await withCompany(db, "a", async (s) => {
        // The first publish gave Ann a shift, 09:00 to 13:00.
        const before = await myNotices(s, "ann-a");
        expect(before.map((n) => [n.eventId, n.seenAt, n.changes.map((c) => [c.kind, c.after?.startMin])])).toEqual([
          [first, null, [["new", 540]]],
        ]);
        expect(before[0]).toMatchObject({ at: NOW, siteId: "main-a", from: "2027-01-04", to: "2027-01-10" });
        // Cy was told nothing yet.
        expect(await myNotices(s, "cy-a")).toEqual([]);
        // The second publish at the main site: Ann's start moves to 10:00 and Cy gets the open cook shift.
        const second = (await publish(s, { siteId: "main-a", ...week }, by, NOW + 20)).eventId!;
        expect(
          (await myNotices(s, "ann-a")).map((n) => [n.eventId, n.changes.map((c) => [c.kind, c.before?.startMin, c.after?.startMin])]),
        ).toEqual([
          [second, [["changed", 540, 600]]],
          [first, [["new", undefined, 540]]],
        ]);
        expect((await myNotices(s, "ann-a", { limit: 1 })).length).toBe(1);
        expect((await myNotices(s, "cy-a")).map((n) => n.changes.map((c) => [c.kind, c.before?.staffId, c.after?.staffId]))).toEqual([
          [["changed", null, "cy-a"]],
        ]);

        expect(await markSeen(s, { eventId: second, staffId: "ann-a", userId: "u-ann" }, NOW + 30)).toEqual({ seenAt: NOW + 30 });
        // Twice is once, and a publish that told the person nothing writes nothing.
        expect(await markSeen(s, { eventId: second, staffId: "ann-a", userId: "u-ann" }, NOW + 40)).toEqual({ seenAt: NOW + 30 });
        await markSeen(s, { eventId: second, staffId: "bob-a", userId: null }, NOW + 40);
        await markSeen(s, { eventId: "no-such-publish", staffId: "ann-a", userId: "u-ann" }, NOW + 40);
        const seen = await s.selectFrom("events").select(["site_id", "user_id", "payload"]).where("type", "=", "roster.seen").execute();
        expect(seen.map((e) => ({ ...e, payload: JSON.parse(e.payload) as unknown }))).toEqual([
          { site_id: "main-a", user_id: "u-ann", payload: { publishId: second, staffId: "ann-a" } },
        ]);
        expect((await myNotices(s, "ann-a")).map((n) => n.seenAt)).toEqual([NOW + 30, null]);

        // For planners: the main site's publishes, newest first, with everyone they told something.
        expect(await publishes(s, "main-a")).toEqual([
          {
            eventId: second,
            at: NOW + 20,
            from: "2027-01-04",
            to: "2027-01-10",
            people: [
              { staffId: "ann-a", seenAt: NOW + 30 },
              { staffId: "cy-a", seenAt: null },
            ],
          },
          {
            eventId: first,
            at: NOW,
            from: "2027-01-04",
            to: "2027-01-10",
            people: [
              { staffId: "ann-a", seenAt: null },
              { staffId: "bob-a", seenAt: null },
            ],
          },
        ]);
        expect((await publishes(s, "main-a", { limit: 1 })).length).toBe(1);
        expect((await publishes(s, "bar-a")).map((p) => p.people.map((x) => x.staffId))).toEqual([[], [], ["bob-a"]]);
      });
      await withCompany(db, "b", async (s) => {
        expect(await myNotices(s, "ann-a")).toEqual([]);
        expect(await publishes(s, "main-a")).toEqual([]);
      });
    });
  });
}
