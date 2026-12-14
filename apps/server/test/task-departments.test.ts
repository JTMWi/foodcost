import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/* Tasks for a department, tasks with no start time, and changing who a given task is for. */
let t: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const ids: Record<string, string> = {};
const day = "2027-06-07";
interface Given {
  id: string;
  title: string;
  staffId: string | null;
  department: string | null;
  startMin: number | null;
}
const onDay = async (who = t.owner) => (await json<{ tasks: Given[] }>(await t.call(`/tasks/day?from=${day}&to=${day}`, who))).tasks;

beforeAll(async () => {
  t = await install("shifts");
  expect((await t.call("/apps", t.owner, "PUT", { tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await t.call("/sites", t.owner)))[0]!.id;
  ids.person = (await json<{ id: string }>(await t.call("/people", t.owner, "POST", { name: "Ann" }))).id;
  ids.task = (await json(await t.call("/tasks/library", t.owner, "POST", { title: "Polish glasses", level: "staff" }))).task.id;
  ids.other = (await json(await t.call("/tasks/library", t.owner, "POST", { title: "Fold napkins", level: "staff" }))).task.id;
}, 60_000);
afterAll(async () => {
  await t.db.close();
});

describe("departments for tasks", () => {
  it("starts with front of house and back of house, and a planner adds one", async () => {
    expect(await json(await t.call("/tasks/departments", t.cook))).toEqual({
      departments: [
        { id: "foh", name: "Front of house" },
        { id: "boh", name: "Back of house" },
      ],
    });
    expect((await t.call("/tasks/departments", t.cook, "PUT", { departments: [] })).status).toBe(403);
    const saved = await t.call("/tasks/departments", t.owner, "PUT", {
      departments: [{ id: "foh", name: "Front of house" }, { id: "boh", name: "Back of house" }, { name: "  Bar " }],
    });
    expect(saved.status).toBe(200);
    const list = (await json<{ departments: { id: string; name: string }[] }>(saved)).departments;
    expect(list.map((d) => d.name)).toEqual(["Front of house", "Back of house", "Bar"]);
    ids.bar = list[2]!.id;
    for (const departments of [[{ name: "" }], [{ name: "Bar" }, { name: "bar" }], "Bar"])
      expect((await t.call("/tasks/departments", t.owner, "PUT", { departments })).status, JSON.stringify(departments)).toBe(400);
  });

  it("gives a task to a department with no person and no start time, and it stays on the day's list after the timed ones", async () => {
    expect(
      (await t.call("/tasks/assignments", t.owner, "POST", { taskId: ids.task, siteId: ids.site, day, department: ids.bar })).status,
    ).toBe(201);
    expect(
      (
        await t.call("/tasks/assignments", t.owner, "POST", {
          taskId: ids.other,
          siteId: ids.site,
          day,
          start: "09:00",
          staffId: ids.person,
        })
      ).status,
    ).toBe(201);
    expect(
      (await t.call("/tasks/assignments", t.owner, "POST", { taskId: ids.task, siteId: ids.site, day, department: "nope" })).status,
    ).toBe(400);
    const tasks = await onDay();
    expect(tasks.map((x) => [x.title, x.startMin, x.department, x.staffId])).toEqual([
      ["Fold napkins", 540, null, ids.person],
      ["Polish glasses", null, ids.bar, null],
    ]);
    ids.given = tasks[1]!.id;
    // Staff see it too: a task with no time is not hidden.
    expect((await onDay(t.cook)).map((x) => x.title)).toContain("Polish glasses");
  });

  it("changes who a given task is for and when it starts; only planners may", async () => {
    expect((await t.call(`/tasks/assignments/${ids.given}`, t.cook, "PUT", { staffId: ids.person })).status).toBe(403);
    expect((await t.call(`/tasks/assignments/${ids.given}`, t.owner, "PUT", { staffId: ids.person, start: "14:30" })).status).toBe(200);
    let mine = (await onDay()).find((x) => x.id === ids.given)!;
    expect([mine.staffId, mine.department, mine.startMin]).toEqual([ids.person, ids.bar, 870]);
    expect((await t.call(`/tasks/assignments/${ids.given}`, t.owner, "PUT", { staffId: "", department: "foh", start: "" })).status).toBe(
      200,
    );
    mine = (await onDay()).find((x) => x.id === ids.given)!;
    expect([mine.staffId, mine.department, mine.startMin]).toEqual([null, "foh", null]);
    for (const body of [{ staffId: "nobody" }, { department: "nope" }, { start: "5pm" }])
      expect((await t.call(`/tasks/assignments/${ids.given}`, t.owner, "PUT", body)).status, JSON.stringify(body)).toBe(400);
  });

  it("keeps a task whose department was taken off the list: it just has none to show", async () => {
    expect((await t.call(`/tasks/assignments/${ids.given}`, t.owner, "PUT", { department: ids.bar })).status).toBe(200);
    expect((await t.call("/tasks/departments", t.owner, "PUT", { departments: [{ id: "foh", name: "Front of house" }] })).status).toBe(200);
    expect((await onDay()).map((x) => x.title)).toContain("Polish glasses");
  });
});
