import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, publish } from "@foodcost/roster";
import {
  completeTask,
  confirmClockOut,
  createTask,
  getGiven,
  giveTask,
  levelOf,
  listGiven,
  listTasks,
  putMedia,
  readMedia,
  removeAssignment,
  removeMedia,
  removeTask,
  seesLevel,
  sniffMedia,
  tickStep,
  updateTask,
  type Viewer,
} from "../src/index.ts";
import { ctx, NOW, world } from "../../shifts/test/setup.ts";

/* 4 January 2027 is a Monday. Ann, Bob and Cy are staff of business "a". */
const staffer: Viewer = { level: "staff", staffId: "ann-a", plans: false };
const bob: Viewer = { level: "staff", staffId: "bob-a", plans: false };
const chef: Viewer = { level: "chef", staffId: null, plans: false };
const manager: Viewer = { level: "manager", staffId: null, plans: true };
const week = { from: "2027-01-04", to: "2027-01-10" };

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
const MP4 = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

describe("levels", () => {
  it("are seen by their own level and the ones above, never below", () => {
    expect(seesLevel("chef", "cook")).toBe(true);
    expect(seesLevel("chef", "chef")).toBe(true);
    expect(seesLevel("cook", "chef")).toBe(false);
    expect(seesLevel("staff", "owner")).toBe(false);
    expect(seesLevel("owner", "staff")).toBe(true);
    expect(levelOf(null)).toBe("staff");
    expect(() => levelOf("boss")).toThrow(/Choose a level/);
  });
  it("tells media apart by their bytes", () => {
    expect(sniffMedia(JPEG)).toMatchObject({ mime: "image/jpeg", kind: "picture" });
    expect(sniffMedia(MP4)).toMatchObject({ mime: "video/mp4", kind: "video" });
    expect(sniffMedia(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`tasks on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const inB = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const ids: Record<string, string> = {};

    it("keeps a task with its steps in order, and writes only the steps that changed", async () => {
      await inA(async (s) => {
        const made = await createTask(s, ctx(), "manager", {
          title: " Open the bar ",
          instructions: "Before doors open.",
          minutes: 20,
          steps: ["Lights on", "", "Count the float", { text: "Check the taps" }],
        });
        ids.open = made.id;
        expect(made).toMatchObject({ title: "Open the bar", level: "staff", minutes: 20, archived: false });
        expect(made.steps.map((x) => x.text)).toEqual(["Lights on", "Count the float", "Check the taps"]);
        const [lights, , taps] = made.steps;
        // Keep the first and last (the first with new words), drop the middle, add one.
        const next = await updateTask(s, ctx(), "manager", made.id, {
          steps: [{ id: lights!.id, text: "Lights and music on" }, { id: taps!.id, text: "Check the taps" }, "Wipe the bar"],
        });
        expect(next.steps.map((x) => x.text)).toEqual(["Lights and music on", "Check the taps", "Wipe the bar"]);
        expect(next.steps[0]!.id).toBe(lights!.id);
        expect(next.steps[1]!.id).toBe(taps!.id);
        const changes = await s.selectFrom("changes").select(["entity", "op"]).where("entity", "=", "task_steps").execute();
        // 3 made, then 2 updated (the new words; the last one moved up), 1 deleted, 1 made.
        expect(changes.filter((c) => c.op === "update")).toHaveLength(2);
        expect(changes.filter((c) => c.op === "delete")).toHaveLength(1);
      });
    });

    it("refuses what makes no sense, with a message and the field", async () => {
      await inA(async (s) => {
        await expect(createTask(s, ctx(), "manager", { title: "  " })).rejects.toMatchObject({ field: "title" });
        await expect(createTask(s, ctx(), "manager", { title: "x", minutes: 0 })).rejects.toMatchObject({ field: "minutes" });
        await expect(createTask(s, ctx(), "manager", { title: "x", steps: "no" })).rejects.toMatchObject({ field: "steps" });
        await expect(createTask(s, ctx(), "manager", { title: "x", level: "owner" })).rejects.toMatchObject({ field: "level" });
        await expect(updateTask(s, ctx(), "manager", "nope", { title: "x" })).rejects.toMatchObject({ field: "id" });
      });
    });

    it("lists the library by the viewer's level", async () => {
      await inA(async (s) => {
        ids.chefs = (await createTask(s, ctx(), "owner", { title: "Order the fish", level: "chef" })).id;
        ids.owners = (await createTask(s, ctx(), "owner", { title: "Review the till", level: "owner" })).id;
        const titles = async (viewer: string) => (await listTasks(s, { viewer })).map((t) => t.title);
        expect(await titles("staff")).toEqual(["Open the bar"]);
        expect(await titles("chef")).toEqual(["Open the bar", "Order the fish"]);
        expect(await titles("owner")).toEqual(["Open the bar", "Order the fish", "Review the till"]);
      });
    });

    it("keeps pictures and videos by their bytes, and refuses the rest", async () => {
      await inA(async (s) => {
        const pic = await putMedia(s, { taskId: ids.open!, name: "C:\\fakepath\\bar.png", bytes: JPEG }, NOW);
        expect(pic).toMatchObject({ name: "bar.jpg", mime: "image/jpeg", kind: "picture" });
        const vid = await putMedia(s, { taskId: ids.open!, name: "clip", bytes: MP4 }, NOW + 1);
        expect(vid.kind).toBe("video");
        await expect(putMedia(s, { taskId: ids.open!, name: "x", bytes: Uint8Array.from([1, 2, 3]) }, NOW)).rejects.toMatchObject({
          field: "file",
        });
        await expect(putMedia(s, { taskId: ids.open!, name: "x", bytes: new Uint8Array(0) }, NOW)).rejects.toThrow(/empty/);
        const read = await readMedia(s, pic.id);
        expect(read.mime).toBe("image/jpeg");
        expect((await listTasks(s, { viewer: "staff" }))[0]!.media.map((m) => m.kind)).toEqual(["picture", "video"]);
        await removeMedia(s, vid.id);
        expect((await listTasks(s, { viewer: "staff" }))[0]!.media).toHaveLength(1);
      });
    });

    it("gives a task to a person, and the person and their level see it", async () => {
      await inA(async (s) => {
        const mineId = await giveTask(s, ctx(), {
          taskId: ids.open,
          siteId: "main-a",
          day: "2027-01-05",
          staffId: "ann-a",
          start: "16:30",
        });
        ids.mine = mineId;
        await giveTask(s, ctx(), { taskId: ids.chefs, siteId: "main-a", day: "2027-01-05", staffId: "bob-a" });
        await giveTask(s, ctx(), { taskId: ids.owners, siteId: "main-a", day: "2027-01-05" });
        const titles = async (v: Viewer) => (await listGiven(s, week, v)).map((g) => g.title);
        // Ann: hers, and nothing above staff. Bob: his chef task is his, so he sees it, plus the staff-level one.
        expect(await titles(staffer)).toEqual(["Open the bar"]);
        expect(await titles(bob)).toEqual(["Open the bar", "Order the fish"]);
        expect(await titles(chef)).toEqual(["Open the bar", "Order the fish"]);
        expect(await titles({ level: "owner", staffId: null, plans: true })).toHaveLength(3);
        const mine = (await listGiven(s, week, staffer))[0]!;
        expect(mine).toMatchObject({ mine: true, canTick: true, canComplete: false, startMin: 990, staffName: "Ann" });
        // Another staff member sees it at their level but cannot tick it for Ann.
        const seen = (await listGiven(s, week, bob)).find((g) => g.id === ids.mine)!;
        expect(seen).toMatchObject({ mine: false, canTick: false });
        await expect(tickStep(s, { id: ids.mine!, stepId: mine.steps[0]!.id, done: true }, bob)).rejects.toThrow(/not given to you/);
      });
    });

    it("completes only when every step is ticked, logs it once, and then locks the steps", async () => {
      await inA(async (s) => {
        const g = (await getGiven(s, ids.mine!, staffer))!;
        await expect(completeTask(s, { id: g.id, userId: "u1" }, staffer, NOW)).rejects.toThrow(/Tick every step/);
        let now = g;
        for (const step of g.steps) now = await tickStep(s, { id: g.id, stepId: step.id, done: true }, staffer);
        expect(now.canComplete).toBe(true);
        // A tick can be taken off again before it is complete.
        now = await tickStep(s, { id: g.id, stepId: g.steps[0]!.id, done: false }, staffer);
        expect(now.canComplete).toBe(false);
        await tickStep(s, { id: g.id, stepId: g.steps[0]!.id, done: true }, staffer);
        await expect(tickStep(s, { id: g.id, stepId: "nope", done: true }, staffer)).rejects.toMatchObject({ field: "stepId" });
        const done = await completeTask(s, { id: g.id, userId: "u1" }, staffer, NOW);
        expect(done.completedAt).toBe(NOW);
        await completeTask(s, { id: g.id, userId: "u1" }, staffer, NOW + 5);
        const log = await s
          .selectFrom("events")
          .select(["type", "payload", "site_id", "business_date"])
          .where("type", "=", "task.completed")
          .execute();
        expect(log).toHaveLength(1);
        expect(log[0]).toMatchObject({ site_id: "main-a", business_date: "2027-01-05" });
        expect(JSON.parse(log[0]!.payload)).toMatchObject({
          title: "Open the bar",
          staffId: "ann-a",
          steps: ["Lights and music on", "Check the taps", "Wipe the bar"],
        });
        await expect(tickStep(s, { id: g.id, stepId: g.steps[0]!.id, done: false }, staffer)).rejects.toThrow(/complete/);
      });
    });

    it("a task for nobody in particular can be done by anyone who sees it", async () => {
      await inA(async (s) => {
        const id = await giveTask(s, ctx(), { taskId: ids.chefs, siteId: "main-a", day: "2027-01-06" });
        const seen = (await listGiven(s, week, chef)).find((g) => g.id === id)!;
        expect(seen).toMatchObject({ staffId: null, canTick: true, canComplete: true } /* no steps: nothing left to tick */);
        // Nobody to hand it to, so a staff member below chef level does not even see it.
        expect((await listGiven(s, week, staffer)).some((g) => g.id === id)).toBe(false);
      });
    });

    it("a task on a shift reaches its person only once the shift is published, and follows the shift", async () => {
      await inA(async (s) => {
        const shift = (
          await addShift(s, ctx(), { siteId: "main-a", day: "2027-01-07", start: "17:00", end: "23:00", staffId: "cy-a" }, NOW)
        ).shift;
        const id = await giveTask(s, ctx(), { taskId: ids.open, shiftId: shift.id, siteId: "bar-a", day: "2030-01-01", staffId: "bob-a" });
        const cy: Viewer = { level: "staff", staffId: "cy-a", plans: false };
        // The shift's site, day and person win over what was typed.
        const draft = (await listGiven(s, week, manager)).find((g) => g.id === id)!;
        expect(draft).toMatchObject({ siteId: "main-a", day: "2027-01-07", staffId: "cy-a", startMin: 1020, shiftId: shift.id });
        expect((await listGiven(s, week, cy)).some((g) => g.id === id)).toBe(false);
        await publish(s, { siteId: "main-a", ...week }, { userId: "u1" }, NOW);
        expect((await listGiven(s, week, cy)).find((g) => g.id === id)).toMatchObject({ mine: true, day: "2027-01-07" });
        await removeAssignment(s, ctx(), id);
        expect((await listGiven(s, week, cy)).some((g) => g.id === id)).toBe(false);
      });
    });

    it("archives a task that was given out and deletes one that was not", async () => {
      await inA(async (s) => {
        expect(await removeTask(s, ctx(), "owner", ids.open!, NOW)).toEqual({ archived: true });
        expect((await listTasks(s, { viewer: "owner" })).some((t) => t.id === ids.open)).toBe(false);
        expect((await listTasks(s, { viewer: "owner", archived: true })).find((t) => t.id === ids.open)?.archived).toBe(true);
        await expect(giveTask(s, ctx(), { taskId: ids.open, siteId: "main-a", day: "2027-01-08" })).rejects.toMatchObject({
          field: "taskId",
        });
        const lone = await createTask(s, ctx(), "manager", { title: "Lone", steps: ["a"] });
        await putMedia(s, { taskId: lone.id, name: "p", bytes: JPEG }, NOW);
        expect(await removeTask(s, ctx(), "manager", lone.id)).toEqual({ archived: false });
        expect(await s.selectFrom("task_media").select("id").where("task_id", "=", lone.id).execute()).toHaveLength(0);
        expect(await s.selectFrom("task_steps").select("id").where("task_id", "=", lone.id).execute()).toHaveLength(0);
      });
    });

    it("writes the clock-out answer on the tasks a person still has open that day, once", async () => {
      await inA(async (s) => {
        const task = await createTask(s, ctx(), "manager", { title: "Close the till", steps: ["Count", "Lock"] });
        const mine = await giveTask(s, ctx(), { taskId: task.id, siteId: "main-a", day: "2027-02-01", staffId: "cy-a" });
        const other = await giveTask(s, ctx(), { taskId: task.id, siteId: "main-a", day: "2027-02-01", staffId: "bob-a" });
        const cy: Viewer = { level: "staff", staffId: "cy-a", plans: false };
        expect(await confirmClockOut(s, "cy-a", "2027-02-01", cy, NOW)).toBe(1);
        const stamped = async (id: string) =>
          (await s.selectFrom("task_assignments").select("clock_out_confirmed_at").where("id", "=", id).executeTakeFirstOrThrow())
            .clock_out_confirmed_at;
        expect(Number(await stamped(mine))).toBe(NOW);
        expect(await stamped(other)).toBeNull();
        // Said once: asking again changes nothing.
        expect(await confirmClockOut(s, "cy-a", "2027-02-01", cy, NOW + 1000)).toBe(0);
        expect(Number(await stamped(mine))).toBe(NOW);
        // Another day, nothing open.
        expect(await confirmClockOut(s, "cy-a", "2027-02-02", cy, NOW)).toBe(0);
      });
    });

    it("keeps one business's tasks away from the other", async () => {
      await inB(async (s) => {
        expect(await listTasks(s, { viewer: "owner", archived: true })).toEqual([]);
        expect(await listGiven(s, week, manager)).toEqual([]);
        await expect(giveTask(s, ctx(), { taskId: ids.chefs, siteId: "main-b", day: "2027-01-05" })).rejects.toMatchObject({
          field: "taskId",
        });
      });
    });
  });
}
