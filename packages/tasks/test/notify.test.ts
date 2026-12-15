import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addSubscription, setNotifyChoices, setPushOn } from "@foodcost/push";
import { addShift, publish } from "@foodcost/roster";
import { changeAssignment, createTask, giveTask, queueLateTaskPushes, setTaskLateMinutes, taskLateMinutes } from "../src/index.ts";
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

/*
 * Late tasks (John's rule, 2026-12-15), worked by hand. Main is in Brussels, an hour ahead of UTC in January.
 * Monday 11 January 2027: Ann works 09:00-17:00 (told). The margin is the standard 30 minutes.
 *   "Stock" takes 45 minutes and starts at 10:00: not started at 10:00 (09:00 UTC) while no step is ticked.
 *     It must be started by 17:00 - 45 - 30 = 15:45 (14:45 UTC) to be finished before the shift ends.
 *   "Fridge" takes 60 minutes and has no start: start now at 17:00 - 60 - 30 = 15:30 (14:30 UTC).
 *   "Bins" says no minutes and no start: start now at 17:00 - 30 = 16:30 (15:30 UTC).
 */
const DAY = "2027-01-11";
const utc = (hhmm: string) => Date.parse(`${DAY}T${hhmm}:00Z`);
const everyone = { all: true, positions: [], sites: [] };

for (const target of TARGETS) {
  describe(`late tasks on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const seen = new Set<string>();
    const fresh = async () => {
      const rows = await a((s) => s.selectFrom("push_outbox").select(["id", "user_id", "kind", "title", "body"]).execute());
      const out = rows.filter((r) => !seen.has(r.id)).sort((x, y) => x.user_id.localeCompare(y.user_id) || x.body.localeCompare(y.body));
      for (const r of out) seen.add(r.id);
      return out.map(({ id: _id, ...rest }) => rest);
    };
    // The boss plans everyone; the floor planner plans servers only and Ann has no position, so she is out of their reach.
    const planners = [
      { userId: "u-boss", reach: everyone, publishes: true },
      { userId: "u-floor", reach: { all: false, positions: ["server-a"], sites: [] }, publishes: true },
    ];

    beforeAll(async () => {
      let admin: Awaited<ReturnType<typeof world>>["admin"];
      ({ db, admin, close } = await world(target));
      await admin.kysely.updateTable("staff").set({ user_id: "u-ann" }).where("id", "=", "ann-a").execute();
      await a(async (s) => {
        await setPushOn(s, true);
        for (const user of ["u-ann", "u-boss", "u-floor"])
          await addSubscription(
            s,
            user,
            { endpoint: `https://fcm.googleapis.com/fcm/send/${user}`, keys: KEY, app: "shifts", label: "Chrome on Android" },
            NOW,
          );
        await addShift(s, by("u1"), { siteId: "main-a", staffId: "ann-a", day: DAY, start: "09:00", end: "17:00" }, NOW);
        await publish(s, { siteId: "main-a", from: DAY, to: DAY }, { userId: "u1" }, NOW);
        const stock = await createTask(s, by("u1"), "manager", { title: "Stock", minutes: 45, steps: ["Count", "Write down"] });
        const fridge = await createTask(s, by("u1"), "manager", { title: "Fridge", minutes: 60, steps: ["Empty it"] });
        const bins = await createTask(s, by("u1"), "manager", { title: "Bins", steps: ["Out"] });
        ids.stock = await giveTask(s, by("u1"), { taskId: stock.id, siteId: "main-a", day: DAY, staffId: "ann-a", start: "10:00" }, NOW);
        ids.fridge = await giveTask(s, by("u1"), { taskId: fridge.id, siteId: "main-a", day: DAY, staffId: "ann-a" }, NOW);
        ids.bins = await giveTask(s, by("u1"), { taskId: bins.id, siteId: "main-a", day: DAY, staffId: "ann-a" }, NOW);
      });
      await fresh(); // the publish and the three tasks given
    }, 60_000);
    afterAll(async () => close());

    it("keeps the business's margin, 30 minutes until it says otherwise", async () => {
      expect(await a((s) => taskLateMinutes(s))).toBe(30);
      await expect(a((s) => setTaskLateMinutes(s, 500))).rejects.toThrow("Give a whole number of minutes from 0 to 240.");
      await expect(a((s) => setTaskLateMinutes(s, "30"))).rejects.toThrow(/whole number/);
    });

    it("says a task was not started at its planned start, to the person and the planner who plans them, once", async () => {
      // 08:59 UTC: a minute before the planned start of Stock. Nothing is late.
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("08:59")))).toBe(0);
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("09:00")))).toBe(2);
      expect(await fresh()).toEqual([
        { user_id: "u-ann", kind: "tasklate", title: "Task not started", body: "A task of Mon 11 Jan has not been started." },
        { user_id: "u-boss", kind: "tasklate", title: "Task not started", body: "Ann has a task of Mon 11 Jan that has not been started." },
      ]);
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("09:01")))).toBe(0);
    });

    it("says a task has to be started now once its time and the margin no longer fit before the shift ends", async () => {
      // 14:29 UTC: Fridge still fits (an hour of work and half an hour to spare end at 17:00 exactly). 14:30: start now.
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("14:29")))).toBe(0);
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("14:30")))).toBe(2);
      expect(await fresh()).toEqual([
        {
          user_id: "u-ann",
          kind: "tasklate",
          title: "Start your task now",
          body: "A task of Mon 11 Jan has to be started now to be finished before your shift ends.",
        },
        {
          user_id: "u-boss",
          kind: "tasklate",
          title: "Task not started",
          body: "Ann has a task of Mon 11 Jan that has to be started now to be finished before the shift ends.",
        },
      ]);
      // 14:45 UTC: Stock (45 minutes). Ann ticked a step of it a minute before: she is at it, so nothing.
      await a(async (s) => {
        await s
          .updateTable("task_assignments")
          .set({ done_steps: JSON.stringify(["x"]) })
          .where("id", "=", ids.stock!)
          .execute();
      });
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("14:45")))).toBe(0);
    });

    it("counts a task without minutes as the margin alone, follows a changed margin, and says nothing about a finished one", async () => {
      // A longer margin moves Bins from 16:30 to 16:15 local (15:15 UTC).
      expect(await a((s) => setTaskLateMinutes(s, 45))).toBe(45);
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("15:14")))).toBe(0);
      // Finished in the meantime: nothing.
      await a(async (s) => {
        await s.updateTable("task_assignments").set({ completed_at: NOW }).where("id", "=", ids.bins!).execute();
      });
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("15:15")))).toBe(0);
      await a(async (s) => {
        await s.updateTable("task_assignments").set({ completed_at: null }).where("id", "=", ids.bins!).execute();
      });
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("15:15")))).toBe(2);
      expect((await fresh()).map((r) => r.user_id)).toEqual(["u-ann", "u-boss"]);
      // After the shift there is nothing left to start in time.
      expect(await a((s) => queueLateTaskPushes(s, planners, utc("16:30")))).toBe(0);
    });
  });
}
