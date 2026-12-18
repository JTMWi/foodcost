import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addSubscription, setNotifyChoices, setPushOn } from "@foodcost/push";
import {
  addShift,
  askForShift,
  askTimeOff,
  decideTimeOff,
  offerShift,
  publish,
  queuePlannerPushes,
  takeSwap,
  type PushPlanner,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/*
 * What planners hear on their phone (ADR 0033, phase 2), worked by hand. Week of Monday 4 January 2027 at Main.
 * Ann and Bob are cooks, Cy is a server; all three have a login.
 * Planners, all with a phone:
 *   u-boss   plans everyone and may publish.
 *   u-chef   plans the cooks only (position cook) and may publish.
 *   u-floor  plans the servers only and may publish.
 *   u-draft  plans everyone but may not publish: a swap is not theirs to answer.
 *   u-ann    Ann herself plans everyone too: she is never told about what she asked herself.
 */
const MON = "2027-01-04";
const TUE = "2027-01-05";
const KEY = { p256dh: "BJ" + "A".repeat(85), auth: "A".repeat(22) };
const everyone = { all: true, positions: [], sites: [] };
const PLANNERS: PushPlanner[] = [
  { userId: "u-boss", reach: everyone, publishes: true },
  { userId: "u-chef", reach: { all: false, positions: ["cook-a"], sites: [] }, publishes: true },
  { userId: "u-floor", reach: { all: false, positions: ["server-a"], sites: [] }, publishes: true },
  { userId: "u-draft", reach: everyone, publishes: false },
  { userId: "u-ann", reach: everyone, publishes: true },
];

for (const target of TARGETS) {
  describe(`notifications for planners on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const seen = new Set<string>();
    /** The rows queued since the last look, by person: who, and the words. */
    const fresh = async () => {
      const rows = await a((s) => s.selectFrom("push_outbox").select(["id", "user_id", "kind", "title", "body", "url"]).execute());
      const out = rows.filter((r) => !seen.has(r.id)).sort((x, y) => x.user_id.localeCompare(y.user_id) || x.body.localeCompare(y.body));
      for (const r of out) seen.add(r.id);
      return out.map(({ id: _id, ...rest }) => rest);
    };

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      for (const [staff, user, position] of [
        ["ann-a", "u-ann", "cook-a"],
        ["bob-a", "u-bob", "cook-a"],
        ["cy-a", "u-cy", "server-a"],
      ] as const) {
        await admin.kysely.updateTable("staff").set({ user_id: user }).where("id", "=", staff).execute();
        await contract(admin, { id: `c-${staff}`, staff, type: "OTH", from: "2026-01-01" });
        await admin.kysely
          .insertInto("staff_positions")
          .values({ id: `sp-${staff}`, company_id: "a", staff_id: staff, position_id: position })
          .execute();
      }
      await a(async (s) => {
        await setPushOn(s, true);
        for (const user of [...PLANNERS.map((p) => p.userId), "u-bob", "u-cy"])
          await addSubscription(
            s,
            user,
            { endpoint: `https://fcm.googleapis.com/fcm/send/${user}`, keys: KEY, app: "shifts", label: "Chrome on Android" },
            NOW,
          );
      });
    }, 60_000);
    afterAll(async () => close());

    it("tells the planners in whose reach a person is that days off were asked: a first name and the days, never the note", async () => {
      const bob = await a((s) => askTimeOff(s, ctx(), "bob-a", { from: MON, to: TUE, note: "Hospital, knee" }, { now: NOW }));
      // Bob is a cook: the boss, the chef and the planner without publishing hear it, and Ann, who plans everyone. Not the floor planner.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: bob.id }, NOW))).toBe(4);
      const told = await fresh();
      expect(told.map((r) => r.user_id)).toEqual(["u-ann", "u-boss", "u-chef", "u-draft"]);
      for (const r of told)
        expect(r).toMatchObject({
          kind: "asks",
          title: "Days off asked",
          body: "Bob asks for days off. Mon 4 Jan to Tue 5 Jan.",
          url: "/shifts/#roster/asks",
        });
      // Asked again for the same request: nothing twice.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: bob.id }, NOW))).toBe(0);

      // Ann asks for one day: she plans everyone herself and is not told about her own request.
      const ann = await a((s) => askTimeOff(s, ctx(), "ann-a", { from: TUE, to: TUE }, { now: NOW }));
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: ann.id }, NOW))).toBe(3);
      const forAnn = await fresh();
      expect(forAnn.map((r) => r.user_id)).toEqual(["u-boss", "u-chef", "u-draft"]);
      expect(forAnn[0]!.body).toBe("Ann asks for days off. Tue 5 Jan.");

      // Once it is answered there is nothing left to ask a planner, and a request nobody knows says nothing.
      await a((s) => decideTimeOff(s, ctx(), bob.id, { approve: false }, NOW));
      await fresh(); // Bob's own answer
      expect(
        await a((s) =>
          queuePlannerPushes(s, [{ userId: "u-new", reach: everyone, publishes: true }], { what: "timeoff", id: bob.id }, NOW),
        ),
      ).toBe(0);
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: "no-such" }, NOW))).toBe(0);
      expect(await fresh()).toEqual([]);
    });

    it("tells no planner who switched the kind off, and nobody when there are no planners", async () => {
      await a((s) => setNotifyChoices(s, "u-chef", { push: { asks: false } }, NOW));
      const cy = await a((s) => askTimeOff(s, ctx(), "cy-a", { from: MON, to: MON }, { now: NOW }));
      expect(await a((s) => queuePlannerPushes(s, [], { what: "timeoff", id: cy.id }, NOW))).toBe(0);
      // Cy is a server: the boss, the floor planner, the planner without publishing and Ann.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: cy.id }, NOW))).toBe(4);
      expect((await fresh()).map((r) => r.user_id)).toEqual(["u-ann", "u-boss", "u-draft", "u-floor"]);
      const again = await a((s) => askTimeOff(s, ctx(), "bob-a", { from: "2027-02-01", to: "2027-02-01" }, { now: NOW }));
      // Bob is a cook, and the chef switched these off: boss, draft and Ann are left.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: again.id }, NOW))).toBe(3);
      expect((await fresh()).map((r) => r.user_id)).toEqual(["u-ann", "u-boss", "u-draft"]);
      await a((s) => setNotifyChoices(s, "u-chef", { push: { asks: true } }, NOW));
    });

    it("tells the planners of a position that someone asked for an open shift", async () => {
      // An open cook shift on Tuesday that staff were told is open.
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", positionId: "cook-a", day: TUE, start: "09:00", end: "13:00", available: true }, NOW);
        await publish(s, { siteId: "main-a", from: TUE, to: TUE }, { userId: "u1" }, NOW);
      });
      await fresh();
      const open = await a(
        async (s) =>
          (await s.selectFrom("shifts").select("id").where("day", "=", TUE).where("staff_id", "is", null).executeTakeFirstOrThrow()).id,
      );
      const request = await a((s) => askForShift(s, ctx(), "bob-a", open, { today: "2027-01-02", now: NOW }));
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "shift", id: request.id }, NOW))).toBe(4);
      const told = await fresh();
      expect(told.map((r) => r.user_id)).toEqual(["u-ann", "u-boss", "u-chef", "u-draft"]);
      expect(told[0]).toMatchObject({ kind: "asks", title: "Open shift asked", body: "Bob asks for the open shift of Tue 5 Jan." });
    });

    it("tells the planners who may publish that a swap waits for their answer, and not the two people in it", async () => {
      // Ann works Monday; she gives the shift away to Bob, who says yes.
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: MON, start: "09:00", end: "17:00" }, NOW);
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW);
      });
      const mine = await a(
        async (s) =>
          (await s.selectFrom("shifts").select("id").where("day", "=", MON).where("staff_id", "=", "ann-a").executeTakeFirstOrThrow()).id,
      );
      const offer = await a((s) => offerShift(s, "ann-a", { shiftId: mine, toStaffId: "bob-a" }, NOW));
      // An offer nobody said yes to is not for a planner yet.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "swap", id: offer.id }, NOW))).toBe(0);
      await a((s) => takeSwap(s, offer.id, "bob-a", NOW));
      await fresh(); // the roster push for Ann, the offer for Bob, the yes for Ann
      // Both are cooks: the boss and the chef. Not Ann (her own swap), not the planner who can't publish, not the floor planner.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "swap", id: offer.id }, NOW))).toBe(2);
      const told = await fresh();
      expect(told.map((r) => r.user_id)).toEqual(["u-boss", "u-chef"]);
      expect(told[0]).toMatchObject({
        kind: "asks",
        title: "Shift swap to answer",
        body: "Bob takes the shift of Ann on Mon 4 Jan. It waits for your answer.",
        url: "/shifts/#roster/asks",
      });
    });

    it("tells only the asker's manager first, and everyone with reach when the manager is not among them", async () => {
      await admin.kysely.updateTable("staff").set({ user_id: "u-chef" }).where("id", "=", "gone-a").execute();
      await admin.kysely
        .insertInto("staff_managers")
        .values({ id: "m-bob", company_id: "a", staff_id: "bob-a", manager_id: "gone-a", main: 1, authorities: "[]", created_at: 1 })
        .execute();
      await fresh();
      const ask = await a((s) => askTimeOff(s, ctx(), "bob-a", { from: "2027-01-11", to: "2027-01-11" }, { now: NOW }));
      // Bob's manager is the chef's login: only the chef is told, though the boss and others could answer too.
      expect(await a((s) => queuePlannerPushes(s, PLANNERS, { what: "timeoff", id: ask.id }, NOW))).toBe(1);
      expect((await fresh()).map((r) => r.user_id)).toEqual(["u-chef"]);
      // A manager who cannot answer (out of the list of planners): everyone with reach is told, as before.
      const rest = PLANNERS.filter((p) => p.userId !== "u-chef");
      const ask2 = await a((s) => askTimeOff(s, ctx(), "bob-a", { from: "2027-01-12", to: "2027-01-12" }, { now: NOW }));
      expect(await a((s) => queuePlannerPushes(s, rest, { what: "timeoff", id: ask2.id }, NOW))).toBe(3);
      await admin.kysely.deleteFrom("staff_managers").where("id", "=", "m-bob").execute();
    });
  });
}
