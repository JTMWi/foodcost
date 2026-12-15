import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addSubscription, setNotifyChoices, setPushOn } from "@foodcost/push";
import { addShift, publish } from "@foodcost/roster";
import { changeAssignment, createTask, giveTask } from "../src/index.ts";
import { NOW, world } from "../../shifts/test/setup.ts";

/*
 * The notification for a task someone was given (ADR 0033, phase 2). Ann and Bob have a login and a phone; Cy has
 * a login and no phone. 4 January 2027 is a Monday. The words are the day only: never the task's name.
 */
const KEY = { p256dh: "BJ" + "A".repeat(85), auth: "A".repeat(22) };
let n = 0;
/** A change made by this login. */
const by = (userId: string) => ({ userId, source: "app" as const, batchId: `n-${++n}`, now: NOW });

for (const target of TARGETS) {
  describe(`the notification for a task on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let task = "";
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const seen = new Set<string>();
    const fresh = async () => {
      const rows = await a((s) => s.selectFrom("push_outbox").select(["id", "user_id", "kind", "title", "body", "url"]).execute());
      const out = rows.filter((r) => !seen.has(r.id)).sort((x, y) => x.user_id.localeCompare(y.user_id) || x.body.localeCompare(y.body));
      for (const r of out) seen.add(r.id);
      return out.map(({ id: _id, ...rest }) => rest);
    };

    beforeAll(async () => {
      let admin: Awaited<ReturnType<typeof world>>["admin"];
      ({ db, admin, close } = await world(target));
      for (const [staff, user] of [
        ["ann-a", "u-ann"],
        ["bob-a", "u-bob"],
        ["cy-a", "u-cy"],
      ] as const)
        await admin.kysely.updateTable("staff").set({ user_id: user }).where("id", "=", staff).execute();
      await a(async (s) => {
        await setPushOn(s, true);
        for (const user of ["u-ann", "u-bob"])
          await addSubscription(
            s,
            user,
            { endpoint: `https://fcm.googleapis.com/fcm/send/${user}`, keys: KEY, app: "shifts", label: "Chrome on Android" },
            NOW,
          );
        task = (await createTask(s, by("u1"), "manager", { title: "Deep clean of the walk-in fridge", steps: ["Empty it"] })).id;
      });
    }, 60_000);
    afterAll(async () => close());

    it("tells the person a task was given to, with the day and nothing of the task", async () => {
      await a((s) => giveTask(s, by("u1"), { taskId: task, siteId: "main-a", day: "2027-01-05", staffId: "ann-a" }, NOW));
      expect(await fresh()).toEqual([
        { user_id: "u-ann", kind: "task", title: "New task", body: "You have a task for Tue 5 Jan.", url: "/shifts/#tasks" },
      ]);
    });

    it("says nothing for a task for nobody, for someone without a phone, to the giver themself, or with the kind switched off", async () => {
      await a(async (s) => {
        await giveTask(s, by("u1"), { taskId: task, siteId: "main-a", day: "2027-01-06" }, NOW);
        await giveTask(s, by("u1"), { taskId: task, siteId: "main-a", day: "2027-01-06", staffId: "cy-a" }, NOW);
        // Ann plans her own day: she just did it herself.
        await giveTask(s, by("u-ann"), { taskId: task, siteId: "main-a", day: "2027-01-06", staffId: "ann-a" }, NOW);
        await setNotifyChoices(s, "u-bob", { push: { task: false } }, NOW);
        await giveTask(s, by("u1"), { taskId: task, siteId: "main-a", day: "2027-01-06", staffId: "bob-a" }, NOW);
        await setNotifyChoices(s, "u-bob", { push: { task: true } }, NOW);
      });
      expect(await fresh()).toEqual([]);
    });

    it("tells the new person when a task moves to someone else, and nobody when only its start changes", async () => {
      const id = await a((s) => giveTask(s, by("u1"), { taskId: task, siteId: "main-a", day: "2027-01-07" }, NOW));
      await a((s) => changeAssignment(s, by("u1"), id, { staffId: "bob-a" }));
      expect(await fresh()).toEqual([
        { user_id: "u-bob", kind: "task", title: "New task", body: "You have a task for Thu 7 Jan.", url: "/shifts/#tasks" },
      ]);
      await a((s) => changeAssignment(s, by("u1"), id, { start: "10:00" }));
      await a((s) => changeAssignment(s, by("u1"), id, { staffId: "bob-a" }));
      expect(await fresh()).toEqual([]);
      await a((s) => changeAssignment(s, by("u1"), id, { staffId: "ann-a" }));
      expect((await fresh()).map((r) => r.user_id)).toEqual(["u-ann"]);
    });

    it("waits with a task on a shift until staff were told about the shift", async () => {
      // A draft shift for Bob on Friday: he can't see it, so he can't see the task either.
      const shiftId = await a(async (s) => {
        await addShift(s, by("u1"), { siteId: "main-a", staffId: "bob-a", day: "2027-01-08", start: "09:00", end: "17:00" }, NOW);
        return (await s.selectFrom("shifts").select("id").where("day", "=", "2027-01-08").executeTakeFirstOrThrow()).id;
      });
      await a((s) => giveTask(s, by("u1"), { taskId: task, shiftId }, NOW));
      expect(await fresh()).toEqual([]);
      await a((s) => publish(s, { siteId: "main-a", from: "2027-01-08", to: "2027-01-08" }, { userId: "u1" }, NOW));
      // The publish tells Bob about the shift; the task is on it when he looks.
      expect((await fresh()).map((r) => r.kind)).toEqual(["published"]);
      // A second task on the shift he now knows about is told.
      await a((s) => giveTask(s, by("u1"), { taskId: task, shiftId }, NOW));
      expect(await fresh()).toEqual([
        { user_id: "u-bob", kind: "task", title: "New task", body: "You have a task for Fri 8 Jan.", url: "/shifts/#tasks" },
      ]);
    });
  });
}
