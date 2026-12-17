import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localOf } from "@foodcost/roster";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * The prep display (ADR 0029, amendment "prep display"): tasks and never orders, until "Start receiving orders" on the screen or in
 * the back office; then orders too, until "Stop orders" or the end of the site's day (the next 05:00 on its own clock).
 */
let both: Install;
let alone: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const today = localOf(Date.now(), "Europe/Brussels").day;
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const screen = (on: Install, path: string, cookie: string, method = "GET", body?: unknown) =>
  on.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function paired(on: Install, siteId: string, mode = "prep", config: object = {}): Promise<{ cookie: string; id: string }> {
  const p = await json<{ code: string; secret: string }>(await screen(on, "/pair", "", "POST"));
  const made = await on.call("/screens", on.owner, "POST", { code: p.code, siteId, name: "Prep", mode, config });
  expect(made.status).toBe(201);
  const res = await screen(on, "/pair/poll", "", "POST", { secret: p.secret });
  return { cookie: cookies(res.headers), id: (await json<{ id: string }>(made)).id };
}
const listed = async (on: Install, id: string) =>
  (await json(await on.call("/screens", on.owner))).screens.find((s: { id: string }) => s.id === id) as {
    name: string;
    mode: string;
    config: { ordersUntil: number | null };
  };

beforeAll(async () => {
  both = await install();
  expect((await both.call("/apps", both.owner, "PUT", { shifts: true, tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await both.call("/sites", both.owner)))[0]!.id;
  const task = await json(
    await both.call("/tasks/library", both.manager, "POST", { title: "Chop the onions", level: "staff", steps: [{ text: "Peel" }] }),
  );
  ids.given = (
    await json(await both.call("/tasks/assignments", both.manager, "POST", { taskId: task.task.id, siteId: ids.site, day: today }))
  ).id;
  alone = await install("shifts");
  expect((await alone.call("/apps", alone.owner, "PUT", { tasks: true })).status).toBe(200);
  ids.aloneSite = (await json<{ id: string }[]>(await alone.call("/sites", alone.owner)))[0]!.id;
}, 60_000);
afterAll(async () => {
  both.db.close();
  alone.db.close();
});

describe("a prep display", () => {
  it("shows tasks and no orders, and nothing typed in the back office switches orders on", async () => {
    const { cookie, id } = await paired(both, ids.site!, "prep", { ordersUntil: Date.now() + 3_600_000, shows: "orders" });
    expect((await listed(both, id)).config).toEqual({ ordersUntil: null, ordersStation: null, taskLevel: "cook", language: null });
    const config = await json(await screen(both, "/config", cookie));
    expect(config).toMatchObject({ mode: "prep", canOrders: true, config: { ordersUntil: null } });
    expect((await json(await screen(both, "/tasks", cookie))).tasks.map((t: { id: string }) => t.id)).toEqual([ids.given]);
    expect((await screen(both, "/orders", cookie)).status).toBe(403);
    expect((await screen(both, "/orders/x/sent-back", cookie, "POST", {})).status).toBe(403);
    // Saving the form with an end written into it changes nothing either.
    expect((await both.call(`/screens/${id}`, both.owner, "PATCH", { config: { ordersUntil: Date.now() + 3_600_000 } })).status).toBe(200);
    expect((await listed(both, id)).config).toEqual({ ordersUntil: null, ordersStation: null, taskLevel: "cook", language: null });
  });

  it("receives orders from a tap on the screen until Stop orders, and never past the end of the day", async () => {
    const { cookie, id } = await paired(both, ids.site!);
    expect((await screen(both, "/prep/orders", cookie, "POST", { on: "yes" })).status).toBe(400);
    const before = Date.now();
    const started = await json<{ ordersUntil: number }>(await screen(both, "/prep/orders", cookie, "POST", { on: true }));
    // The end is the next 05:00 on the site's own clock: after now, and at most a day away.
    expect(started.ordersUntil).toBeGreaterThan(before);
    expect(started.ordersUntil - before).toBeLessThanOrEqual(24 * 3_600_000);
    expect(localOf(started.ordersUntil, "Europe/Brussels").minute).toBe(300);
    expect((await json(await screen(both, "/config", cookie))).config.ordersUntil).toBe(started.ordersUntil);
    expect((await screen(both, "/orders", cookie)).status).toBe(200);
    expect((await json(await screen(both, "/tasks", cookie))).tasks).toHaveLength(1);
    // A second tap keeps the same end, and a new name leaves the screen helping.
    expect((await json(await screen(both, "/prep/orders", cookie, "POST", { on: true }))).ordersUntil).toBe(started.ordersUntil);
    expect((await both.call(`/screens/${id}`, both.owner, "PATCH", { name: "Prep two" })).status).toBe(200);
    expect(await listed(both, id)).toMatchObject({ name: "Prep two", config: { ordersUntil: started.ordersUntil } });
    expect((await json(await screen(both, "/prep/orders", cookie, "POST", { on: false }))).ordersUntil).toBeNull();
    expect((await screen(both, "/orders", cookie)).status).toBe(403);
  });

  it("is a prep display again by itself once the end has passed", async () => {
    const { cookie, id } = await paired(both, ids.site!);
    // An end that is already behind us, written the way the switch writes it.
    await both.db.kysely
      .updateTable("devices")
      .set({ config: JSON.stringify({ ordersUntil: Date.now() - 1000 }) })
      .where("id", "=", id)
      .execute();
    expect((await screen(both, "/orders", cookie)).status).toBe(403);
    expect((await screen(both, "/tasks", cookie)).status).toBe(200);
  });

  it("is switched from the back office by who may change screens, and only a prep display", async () => {
    const { cookie, id } = await paired(both, ids.site!);
    expect((await both.call(`/screens/${id}/orders`, both.cook, "POST", { on: true })).status).toBe(403);
    expect((await both.call(`/screens/${id}/orders`, both.owner, "POST", { on: 1 })).status).toBe(400);
    const on = await json<{ ordersUntil: number }>(await both.call(`/screens/${id}/orders`, both.owner, "POST", { on: true }));
    expect(on.ordersUntil).toBeGreaterThan(Date.now());
    expect((await screen(both, "/orders", cookie)).status).toBe(200);
    expect((await json(await both.call(`/screens/${id}/orders`, both.owner, "POST", { on: false }))).ordersUntil).toBeNull();
    expect((await screen(both, "/orders", cookie)).status).toBe(403);
    const kitchen = await paired(both, ids.site!, "kitchen");
    expect((await both.call(`/screens/${kitchen.id}/orders`, both.owner, "POST", { on: true })).status).toBe(400);
    expect((await screen(both, "/prep/orders", kitchen.cookie, "POST", { on: true })).status).toBe(403);
    expect((await both.call("/screens/nope/orders", both.owner, "POST", { on: true })).status).toBe(404);
  });

  it("works without food costing: tasks only, and no orders to start", async () => {
    const { cookie } = await paired(alone, ids.aloneSite!);
    expect(await json(await screen(alone, "/config", cookie))).toMatchObject({ mode: "prep", canOrders: false });
    expect((await screen(alone, "/tasks", cookie)).status).toBe(200);
    expect((await screen(alone, "/prep/orders", cookie, "POST", { on: true })).status).toBe(403);
  });
});
