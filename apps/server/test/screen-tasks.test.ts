import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localOf } from "@foodcost/roster";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * Tasks on a kitchen display (ADR 0029, amendment): the screen lists today's tasks at its own site as the lowest level sees them,
 * opens one, ticks its steps and finishes it as the screen. A screen set to orders only reads no tasks, and one set to tasks only
 * reads no orders.
 */
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const today = localOf(Date.now(), "Europe/Brussels").day;
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const screen = (path: string, cookie: string, method = "GET", body?: unknown) =>
  alone.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function paired(config: object, siteId = ids.site!): Promise<{ cookie: string; id: string }> {
  const p = await json<{ code: string; secret: string }>(await screen("/pair", "", "POST"));
  const made = await alone.call("/screens", alone.owner, "POST", { code: p.code, siteId, name: "Pass", mode: "kitchen", config });
  expect(made.status).toBe(201);
  const res = await screen("/pair/poll", "", "POST", { secret: p.secret });
  return { cookie: cookies(res.headers), id: (await json<{ id: string }>(made)).id };
}

beforeAll(async () => {
  alone = await install("shifts");
  const { call, owner, manager, userIds } = alone;
  expect((await call("/apps", owner, "PUT", { tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.other = (await json<{ id: string }>(await call("/sites", owner, "POST", { name: "Second" }))).id;
  ids.cook = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Cora Cook", userId: userIds.cook! }))).id;
  const task = async (input: object) => (await json(await call("/tasks/library", manager, "POST", input))).task.id as string;
  ids.bar = await task({ title: "Open the bar", level: "staff", minutes: 20, steps: [{ text: "Lights on" }, { text: "Count the float" }] });
  ids.fish = await task({ title: "Order the fish", level: "chef", steps: [{ text: "Call the supplier" }] });
  const give = async (input: object) => (await json(await call("/tasks/assignments", manager, "POST", input))).id as string;
  ids.given = await give({ taskId: ids.bar, siteId: ids.site, day: today, staffId: ids.cook, start: "16:30" });
  ids.chefs = await give({ taskId: ids.fish, siteId: ids.site, day: today });
  ids.elsewhere = await give({ taskId: ids.bar, siteId: ids.other, day: today });
}, 60_000);
afterAll(async () => alone.db.close());

describe("tasks on a kitchen display", () => {
  it("keeps the settings it knows: what it shows, flash, alarm and how loud", async () => {
    const { id } = await paired({ shows: "tasks", flash: false, sound: true, volume: 500, price: 12 });
    const listed = (await json(await alone.call("/screens", alone.owner))).screens.find((s: { id: string }) => s.id === id);
    expect(listed.config).toEqual({
      shows: "tasks",
      flash: false,
      sound: true,
      volume: 100,
      stations: [],
      othersLine: true,
      timerNumbers: true,
      taskLevel: "cook",
      language: null,
    });
    const plain = await paired({});
    const again = (await json(await alone.call("/screens", alone.owner))).screens.find((s: { id: string }) => s.id === plain.id);
    expect(again.config).toEqual({
      shows: "both",
      flash: true,
      sound: true,
      volume: 60,
      stations: [],
      othersLine: true,
      timerNumbers: true,
      taskLevel: "cook",
      language: null,
    });
  });

  it("lists today's tasks of its own site at the lowest level, with a short name and no price", async () => {
    const { cookie } = await paired({ shows: "tasks" });
    const answer = await json(await screen("/tasks", cookie));
    // The chef's task and the one at the other site are not for this screen.
    expect(answer.tasks).toEqual([
      { id: ids.given, title: "Open the bar", minutes: 20, startMin: 990, who: "Cora C.", department: null, steps: 2, stepsDone: 0 },
    ]);
    expect(JSON.stringify(answer)).not.toMatch(/price|cost|cents|total/i);
    expect((await screen(`/tasks/${ids.chefs}`, cookie)).status).toBe(400);
    expect((await screen(`/tasks/${ids.elsewhere}`, cookie)).status).toBe(400);
    expect((await screen("/tasks", "")).status).toBe(401);
  });

  it("lists tasks up to the level its settings say, and cook to start with", async () => {
    const titles = async (config: object) =>
      (await json(await screen("/tasks", (await paired(config)).cookie))).tasks.map((t: { title: string }) => t.title);
    expect(await titles({ shows: "tasks" })).toEqual(["Open the bar"]);
    expect(await titles({ shows: "tasks", taskLevel: "chef" })).toEqual(["Open the bar", "Order the fish"]);
    expect(await titles({ shows: "tasks", taskLevel: "staff" })).toEqual(["Open the bar"]);
    const { cookie } = await paired({ shows: "tasks", taskLevel: "chef" });
    expect((await screen(`/tasks/${ids.chefs}`, cookie)).status).toBe(200);
  });

  it("shows the pictures of a task that is on the screen, and of no other", async () => {
    const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const upload = (taskId: string) =>
      alone.app.request(`${BASE}/api/kitchen/tasks/library/${taskId}/media`, {
        method: "PUT",
        headers: { cookie: alone.manager, origin: BASE, "content-length": String(JPEG.length), "x-file-name": "bar.jpg" },
        body: JPEG as unknown as BodyInit,
      });
    const shown = (await json(await upload(ids.bar!))).media.id as string;
    const hidden = (await json(await upload(ids.fish!))).media.id as string;
    const { cookie } = await paired({ shows: "tasks" });
    expect((await json(await screen(`/tasks/${ids.given}`, cookie))).task.media).toEqual([{ id: shown, kind: "picture" }]);
    const picture = await screen(`/task-media/${shown}`, cookie);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/jpeg");
    expect(picture.headers.get("x-content-type-options")).toBe("nosniff");
    // The chef's task is not on this screen, so neither is its picture.
    expect((await screen(`/task-media/${hidden}`, cookie)).status).toBe(400);
    expect((await screen(`/task-media/${shown}`, (await paired({ shows: "orders" })).cookie)).status).toBe(403);
  });

  it("opens a task, ticks its steps and finishes it as the screen", async () => {
    const { cookie, id } = await paired({ shows: "both" });
    const open = (await json(await screen(`/tasks/${ids.given}`, cookie))).task;
    expect(open).toMatchObject({ title: "Open the bar", canComplete: false, completed: false });
    expect(open.stepList.map((s: { text: string }) => s.text)).toEqual(["Lights on", "Count the float"]);
    const [first, second] = open.stepList.map((s: { id: string }) => s.id) as [string, string];
    expect((await screen(`/tasks/${ids.given}/complete`, cookie, "POST")).status).toBe(400);
    expect((await screen(`/tasks/${ids.given}/steps/${first}`, cookie, "PUT", { done: "yes" })).status).toBe(400);
    expect((await screen(`/tasks/${ids.given}/steps/nope`, cookie, "PUT", { done: true })).status).toBe(400);
    // A screen ticks a task that is given to one person too: it hangs in the kitchen for whoever does the work.
    expect((await json(await screen(`/tasks/${ids.given}/steps/${first}`, cookie, "PUT", { done: true }))).task.stepsDone).toBe(1);
    expect((await json(await screen(`/tasks/${ids.given}/steps/${first}`, cookie, "PUT", { done: false }))).task.stepsDone).toBe(0);
    await screen(`/tasks/${ids.given}/steps/${first}`, cookie, "PUT", { done: true });
    expect((await json(await screen(`/tasks/${ids.given}/steps/${second}`, cookie, "PUT", { done: true }))).task.canComplete).toBe(true);
    // Another site's task cannot be ticked from here by its id.
    expect((await screen(`/tasks/${ids.elsewhere}/steps/${first}`, cookie, "PUT", { done: true })).status).toBe(400);
    const done = await screen(`/tasks/${ids.given}/complete`, cookie, "POST");
    expect(done.status).toBe(200);
    expect((await json(done)).task.completed).toBe(true);
    expect((await json(await screen("/tasks", cookie))).tasks).toEqual([]);
    // The log says which screen finished it; no person did.
    const log = await alone.db.kysely
      .selectFrom("events")
      .select(["device_id", "user_id", "payload"])
      .where("type", "=", "task.completed")
      .execute();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ device_id: id, user_id: null });
    expect(JSON.parse(log[0]!.payload)).toMatchObject({ title: "Open the bar", steps: ["Lights on", "Count the float"] });
  });

  it("answers only what the screen was set to show", async () => {
    const orders = await paired({ shows: "orders" });
    const tasks = await paired({ shows: "tasks" });
    expect((await screen("/tasks", orders.cookie)).status).toBe(403);
    expect((await screen(`/tasks/${ids.elsewhere}`, orders.cookie)).status).toBe(403);
    expect((await screen(`/tasks/${ids.elsewhere}/complete`, orders.cookie, "POST")).status).toBe(403);
    expect((await screen("/orders", tasks.cookie)).status).toBe(403);
    expect((await screen("/orders/x/sent-back", tasks.cookie, "POST", {})).status).toBe(403);
    expect((await screen("/tasks", tasks.cookie)).status).toBe(200);
    expect((await screen("/orders", orders.cookie)).status).toBe(200);
  });

  it("says nothing of tasks once the business switched them off", async () => {
    const { cookie } = await paired({ shows: "tasks" });
    expect((await alone.call("/apps", alone.owner, "PUT", { tasks: false })).status).toBe(200);
    expect(await json(await screen("/tasks", cookie))).toEqual({ tasks: [] });
    expect((await screen(`/tasks/${ids.elsewhere}`, cookie)).status).toBe(403);
  });
});
