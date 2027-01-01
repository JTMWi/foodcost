import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TASK_LEVELS } from "@foodcost/auth";
import { LEVELS } from "@foodcost/tasks";
import { appOfPath } from "../src/app-routes.ts";
import { install, type Install } from "./shift-install.ts";

/*
 * Tasks, an add-on of shift planning (ADR 0022): the switch, who may make and give tasks, who sees which level, steps
 * and completion. 4 January 2027 is a Monday.
 */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const week = "from=2027-01-04&to=2027-01-10";
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, userIds } = alone;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const person = async (name: string, login: string) =>
    (await json<{ id: string }>(await call("/people", owner, "POST", { name, userId: login }))).id;
  ids.help = await person("Hanna", userIds.help!);
  ids.cook = await person("Cora", userIds.cook!);
  ids.chef = await person("Charlie", userIds.chef!);
}, 60_000);
afterAll(async () => alone.db.close());

describe("the tasks add-on", () => {
  it("uses the same levels in the roles and in the tasks package", () => {
    expect([...LEVELS]).toEqual([...TASK_LEVELS]);
  });

  it("belongs to its own app, and is off until an owner switches it on", async () => {
    const { call, owner, manager, cook } = alone;
    for (const p of ["/tasks/day", "/tasks/library", "/tasks/assignments/1/complete", "/my/tasks"]) expect(appOfPath(p), p).toBe("tasks");
    expect(appOfPath("/my/roster")).toBe("shifts");
    expect(appOfPath("/api/v1/tasks/library")).toBe("tasks");
    expect(await json(await call("/apps", cook))).toEqual({
      kitchen: false,
      inventory: false,
      shifts: true,
      tasks: false,
      dimona: true,
      stock: false,
      screens: true,
      accounting: false,
      floor: false,
      quotes: false,
      requests: false,
      mealplan: false,
      foodsafety: false,
      online: false,
      templates: false,
      loyalty: false,
      till: false,
    });
    // Off: nothing of it answers, for anyone, and says which switch it is.
    for (const who of [owner, manager, cook]) {
      const r = await call("/tasks/day?" + week, who);
      expect(r.status).toBe(403);
      expect(await json(r)).toMatchObject({ appOff: "tasks", error: expect.stringContaining("Tasks are switched off") });
    }
    expect((await call("/tasks/library", owner)).status).toBe(403);
    expect((await call("/tasks/library", owner, "POST", { title: "x" })).status).toBe(403);
    expect((await call("/my/tasks?" + week, cook)).status).toBe(403);
    // The rest of shift planning is not affected.
    expect((await call("/people", owner)).status).toBe(200);
    // Only owners and admins switch it.
    expect((await call("/apps", manager, "PUT", { tasks: true })).status).toBe(403);
    expect((await call("/apps", owner, "PUT", { tasks: "yes" })).status).toBe(400);
    expect(await json(await call("/apps", owner, "PUT", { tasks: true }))).toEqual({
      kitchen: false,
      inventory: false,
      shifts: true,
      tasks: true,
      dimona: true,
      stock: false,
      screens: true,
      accounting: false,
      floor: false,
      quotes: false,
      requests: false,
      mealplan: false,
      foodsafety: false,
      online: false,
      templates: false,
      loyalty: false,
      till: false,
    });
    expect((await call("/tasks/day?" + week, cook)).status).toBe(200);
  });

  it("goes off with shift planning, and is not on before the business has chosen", async () => {
    const both = await install();
    try {
      expect(await json(await both.call("/apps", both.owner))).toMatchObject({ tasks: false });
      expect((await both.call("/apps", both.owner, "PUT", { tasks: true })).status).toBe(200);
      // Food costing is on and shift planning is off: tasks have nothing to hang on, so they stay off.
      expect(await json(await both.call("/apps", both.owner))).toMatchObject({ shifts: false, tasks: false });
      expect((await both.call("/tasks/library", both.owner)).status).toBe(403);
    } finally {
      await both.db.close();
    }
  });
});

describe("the library", () => {
  it("is for managers, admins and owners", async () => {
    const { call, owner, manager, cook, chef, viewer } = alone;
    for (const who of [cook, chef, viewer]) {
      expect((await call("/tasks/library", who)).status).toBe(403);
      expect((await call("/tasks/library", who, "POST", { title: "x" })).status).toBe(403);
    }
    const made = await call("/tasks/library", manager, "POST", {
      title: "Open the bar",
      instructions: "Before doors.",
      minutes: 20,
      steps: ["Lights on", "Count the float"],
    });
    expect(made.status).toBe(201);
    const task = (await json(made)).task;
    ids.open = task.id;
    expect(task).toMatchObject({ title: "Open the bar", level: "staff", minutes: 20 });
    expect(task.steps.map((s: { text: string }) => s.text)).toEqual(["Lights on", "Count the float"]);
    // A manager makes tasks up to their own level; an owner makes owner-level ones, which a manager then does not see.
    expect((await call("/tasks/library", manager, "POST", { title: "Tills", level: "owner" })).status).toBe(400);
    ids.chefTask = (await json(await call("/tasks/library", manager, "POST", { title: "Order the fish", level: "chef" }))).task.id;
    ids.ownerTask = (await json(await call("/tasks/library", owner, "POST", { title: "Review the till", level: "owner" }))).task.id;
    const mine = await json(await call("/tasks/library", manager));
    expect(mine.level).toBe("manager");
    expect(mine.tasks.map((t: { title: string }) => t.title)).toEqual(["Open the bar", "Order the fish"]);
    expect((await json(await call("/tasks/library", owner))).tasks).toHaveLength(3);
    expect((await call(`/tasks/library/${ids.ownerTask}`, manager, "PUT", { title: "Mine now" })).status).toBe(400);
  });

  it("keeps pictures by their bytes, shows them to those who see the task, and refuses other files", async () => {
    const { app, call, manager, cook } = alone;
    const upload = (cookie: string, bytes: Uint8Array, name = "bar.jpg") =>
      app.request(`http://localhost:3000/api/kitchen/tasks/library/${ids.open}/media`, {
        method: "PUT",
        headers: {
          cookie,
          origin: "http://localhost:3000",
          "content-length": String(bytes.length),
          "x-file-name": encodeURIComponent(name),
        },
        body: bytes as unknown as BodyInit,
      });
    expect((await upload(cook, JPEG)).status).toBe(403);
    const ok = await upload(manager, JPEG);
    expect(ok.status).toBe(201);
    const media = (await json(ok)).media;
    expect(media).toMatchObject({ name: "bar.jpg", mime: "image/jpeg", kind: "picture" });
    expect((await upload(manager, Uint8Array.from([1, 2, 3, 4]))).status).toBe(400);
    const shown = await call(`/tasks/media/${media.id}`, cook);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/jpeg");
    expect(shown.headers.get("x-content-type-options")).toBe("nosniff");
    // A picture of a task above their level is not theirs to see.
    const upChef = await app.request(`http://localhost:3000/api/kitchen/tasks/library/${ids.chefTask}/media`, {
      method: "PUT",
      headers: { cookie: manager, origin: "http://localhost:3000", "content-length": String(JPEG.length) },
      body: JPEG as unknown as BodyInit,
    });
    const chefPic = (await json(upChef)).media;
    expect((await call(`/tasks/media/${chefPic.id}`, cook)).status).toBe(400);
    expect((await call(`/tasks/media/${chefPic.id}`, alone.chef)).status).toBe(200);
    expect((await call(`/tasks/media/${media.id}`, manager, "DELETE")).status).toBe(200);
    expect((await call(`/tasks/media/${media.id}`, cook)).status).toBe(400);
  });
});

describe("giving tasks and doing them", () => {
  it("gives a task to a person and shows it to them and to those at their level", async () => {
    const { call, manager, cook, help, chef } = alone;
    for (const who of [cook, help]) expect((await call("/tasks/assignments", who, "POST", { taskId: ids.open })).status).toBe(403);
    const a = await call("/tasks/assignments", manager, "POST", {
      taskId: ids.open,
      siteId: ids.site,
      day: "2027-01-05",
      staffId: ids.cook,
      start: "16:30",
    });
    expect(a.status).toBe(201);
    ids.mine = (await json(a)).id;
    const b = await call("/tasks/assignments", manager, "POST", { taskId: ids.chefTask, siteId: ids.site, day: "2027-01-05" });
    ids.chefs = (await json(b)).id;
    expect((await call("/tasks/assignments", manager, "POST", { taskId: "nope", siteId: ids.site, day: "2027-01-05" })).status).toBe(400);
    const titles = async (cookie: string) =>
      (await json(await call("/tasks/day?" + week, cookie))).tasks.map((t: { title: string }) => t.title);
    expect(await titles(help)).toEqual(["Open the bar"]);
    expect(await titles(cook)).toEqual(["Open the bar"]);
    expect(await titles(chef)).toEqual(["Open the bar", "Order the fish"]);
    const seen = (await json(await call("/tasks/day?" + week, cook))).tasks[0];
    expect(seen).toMatchObject({ mine: true, canTick: true, canComplete: false, startMin: 990 });
    expect((await json(await call("/tasks/day?" + week, help))).tasks[0]).toMatchObject({ mine: false, canTick: false });
    expect((await json(await call("/tasks/day?" + week, cook))).me).toMatchObject({ level: "cook", plans: false });
    // The role "kitchen help" is the lowest level, a chef is above a cook.
    expect((await json(await call("/tasks/day?" + week, chef))).me.level).toBe("chef");
    expect((await json(await call("/tasks/day?" + week, help))).me.level).toBe("staff");
  });

  it("completes only when every step is ticked, for the person it was given to, and logs it", async () => {
    const { call, manager, cook, help } = alone;
    const day = async () => (await json(await call("/tasks/day?" + week, cook))).tasks[0];
    const steps = (await day()).steps.map((s: { id: string }) => s.id);
    expect((await call(`/tasks/assignments/${ids.mine}/complete`, cook, "POST", {})).status).toBe(400);
    expect((await call(`/tasks/assignments/${ids.mine}/steps/${steps[0]}`, help, "PUT", { done: true })).status).toBe(400);
    expect((await call(`/tasks/assignments/${ids.mine}/steps/${steps[0]}`, cook, "PUT", { done: "yes" })).status).toBe(400);
    expect((await json(await call(`/tasks/assignments/${ids.mine}/steps/${steps[0]}`, cook, "PUT", { done: true }))).task.canComplete).toBe(
      false,
    );
    expect((await json(await call(`/tasks/assignments/${ids.mine}/steps/${steps[1]}`, cook, "PUT", { done: true }))).task.canComplete).toBe(
      true,
    );
    const done = await call(`/tasks/assignments/${ids.mine}/complete`, cook, "POST", {});
    expect(done.status).toBe(200);
    expect((await json(done)).task.completedAt).toBeGreaterThan(0);
    expect((await call(`/tasks/assignments/${ids.mine}/steps/${steps[0]}`, cook, "PUT", { done: false })).status).toBe(400);
    const log = await alone.db.kysely.selectFrom("events").select(["type", "payload"]).where("type", "=", "task.completed").execute();
    expect(log).toHaveLength(1);
    expect(JSON.parse(log[0]!.payload)).toMatchObject({ title: "Open the bar", steps: ["Lights on", "Count the float"] });
    // A task that was done can't be taken off by a planner by accident, but can be removed if it was a mistake.
    expect((await call(`/tasks/assignments/${ids.mine}`, manager, "DELETE")).status).toBe(200);
  });

  it("lists a person's own tasks for their shifts, and only after the shift is published", async () => {
    const { call, manager, cook } = alone;
    const shift = await call("/shifts", manager, "POST", {
      siteId: ids.site,
      staffIds: [ids.cook],
      day: "2027-01-07",
      start: "17:00",
      end: "23:00",
    });
    const shiftId = (await json(shift)).shifts[0].id;
    const on = await call("/tasks/assignments", manager, "POST", { taskId: ids.open, shiftId });
    expect(on.status).toBe(201);
    expect((await json(await call("/my/tasks?" + week, cook))).tasks).toEqual([]);
    expect(
      (await json(await call("/tasks/day?" + week, manager))).tasks.filter((t: { shiftId: string }) => t.shiftId === shiftId),
    ).toHaveLength(1);
    await call("/roster/publish", manager, "POST", { siteId: ids.site, from: "2027-01-04", to: "2027-01-10" });
    const mine = (await json(await call("/my/tasks?" + week, cook))).tasks;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: "Open the bar", shiftId, day: "2027-01-07", mine: true });
    // Someone with no login in the staff list has no tasks of their own.
    expect((await json(await call("/my/tasks?" + week, alone.viewer))).tasks).toEqual([]);
  });
});
