import type { Context, Hono } from "hono";
import { ordersUntilOf, taskLevelOf, type DeviceIdentity } from "@foodcost/auth";
import { InputError, withCompany, type CompanyScope, type Db } from "@foodcost/db";
import { localOf } from "@foodcost/roster";
import { listSites } from "@foodcost/staff";
import { completeTask, listGiven, readMedia, tickStep, type GivenTask, type Viewer } from "@foodcost/tasks";
import type { ScreenKit, Vars } from "./screen-routes.ts";

/**
 * Tasks on a kitchen display (ADR 0029, amendment "tasks on the kitchen display"): today's open tasks at the screen's own site, one
 * of them opened with its steps and pictures, a step ticked, a task finished. Nobody signs in on a wall screen, so a tick or a finish
 * is the screen's: the `task.completed` event names the device. The screen sees the tasks up to the level its settings say (cook to start with) and nothing of another
 * day or site, and an id it sends is looked up in that same list, never on its own. Only shift planning code is imported.
 */
/** What a screen sees: tasks up to the level its settings say ("cook" to start with, so tasks made from recipes show). */
const viewerOf = (d: DeviceIdentity): Viewer => ({ level: taskLevelOf(d.config), staffId: null, plans: false, ticksAll: true });

/**
 * What the screen's settings say it shows; a kitchen display set before the choice existed shows both. A prep display shows tasks,
 * and orders too only while someone has switched them on (until "Stop orders" or the end of the day).
 */
export const showsOf = (d: DeviceIdentity, at: number): "orders" | "tasks" | "both" => {
  if (d.mode === "prep") return (ordersUntilOf(d.config) ?? 0) > at ? "both" : "tasks";
  return d.config.shows === "orders" || d.config.shows === "tasks" ? d.config.shows : "both";
};
/** The screens that show tasks and, when set so, orders. */
export const KITCHEN_SCREENS = ["kitchen", "prep"] as const;

/** Today's tasks at a screen's site, finished ones included, as the screen may see them. */
export async function todayOnScreen(s: CompanyScope, d: DeviceIdentity, at: number): Promise<GivenTask[]> {
  const tz = (await listSites(s)).find((x) => x.id === d.siteId)?.timeZone ?? "Europe/Brussels";
  const day = localOf(at, tz).day;
  return (await listGiven(s, { from: day, to: day, siteId: d.siteId }, viewerOf(d))).filter((t) => t.day === day);
}
/** One of them by its id; an id that is not in today's list of this screen is "not there", whatever it names. */
export async function taskOnScreen(s: CompanyScope, d: DeviceIdentity, id: string, at: number): Promise<GivenTask> {
  const found = (await todayOnScreen(s, d, at)).find((t) => t.id === id);
  if (!found) throw new InputError("That task isn't on this screen any more.", "id");
  return found;
}

export function screenTasks(app: Hono<Vars>, kit: ScreenKit, opts: { db: Db; now: () => number; shortName: (display: string) => string }) {
  const { db, now, shortName } = opts;

  const today = (s: CompanyScope, d: DeviceIdentity) => todayOnScreen(s, d, now());
  const mine = (s: CompanyScope, d: DeviceIdentity, id: string) => taskOnScreen(s, d, id, now());
  /** Closed when the screen is set to orders only, or the business switched tasks off. */
  const open = async (c: Context<Vars>): Promise<Response | null> => {
    const d = c.get("screen");
    if (showsOf(d, now()) === "orders") return c.json({ error: "This screen shows orders only." }, 403);
    if (!(await kit.appOn(d, "tasks"))) return c.json({ error: "Tasks are switched off for this business." }, 403);
    return null;
  };

  const line = (t: GivenTask) => ({
    id: t.id,
    title: t.title,
    minutes: t.minutes,
    startMin: t.startMin,
    who: t.staffName ? shortName(t.staffName) : null,
    department: t.departmentName,
    steps: t.steps.length,
    stepsDone: t.steps.filter((x) => x.done).length,
  });
  const whole = (t: GivenTask) => ({
    ...line(t),
    instructions: t.instructions,
    note: t.note,
    stepList: t.steps,
    media: t.media.map((m) => ({ id: m.id, kind: m.kind })),
    canComplete: t.canComplete,
    completed: t.completedAt != null,
  });

  app.get("/tasks", kit.need(KITCHEN_SCREENS), async (c) => {
    const d = c.get("screen");
    if (showsOf(d, now()) === "orders") return c.json({ error: "This screen shows orders only." }, 403);
    // A business without tasks gets an empty list, not a refusal: the page then says there is nothing to do.
    if (!(await kit.appOn(d, "tasks"))) return c.json({ tasks: [] });
    const list = await withCompany(db, d.companyId, (s) => today(s, d));
    return c.json({ tasks: list.filter((t) => t.completedAt == null).map(line) });
  });

  app.get("/tasks/:id", kit.need(KITCHEN_SCREENS), async (c) => {
    const no = await open(c);
    if (no) return no;
    const d = c.get("screen");
    return c.json({ task: whole(await withCompany(db, d.companyId, (s) => mine(s, d, c.req.param("id") ?? ""))) });
  });

  app.put("/tasks/:id/steps/:stepId", kit.need(KITCHEN_SCREENS), async (c) => {
    const no = await open(c);
    if (no) return no;
    const d = c.get("screen");
    const input = (await c.req.json().catch(() => ({}))) as { done?: unknown };
    if (typeof input.done !== "boolean") throw new InputError("Say whether the step is done.", "done");
    const task = await withCompany(db, d.companyId, async (s) => {
      const t = await mine(s, d, c.req.param("id") ?? "");
      return tickStep(s, { id: t.id, stepId: c.req.param("stepId") ?? "", done: input.done as boolean }, viewerOf(d));
    });
    return c.json({ task: whole(task) });
  });

  app.post("/tasks/:id/complete", kit.need(KITCHEN_SCREENS), async (c) => {
    const no = await open(c);
    if (no) return no;
    const d = c.get("screen");
    const task = await withCompany(db, d.companyId, async (s) => {
      const t = await mine(s, d, c.req.param("id") ?? "");
      return completeTask(s, { id: t.id, userId: null, deviceId: d.deviceId }, viewerOf(d), now());
    });
    return c.json({ task: whole(task) });
  });

  /** A picture or video of a task that is on this screen today; any other id is "not there". */
  app.get("/task-media/:id", kit.need(KITCHEN_SCREENS), async (c) => {
    const no = await open(c);
    if (no) return no;
    const d = c.get("screen");
    const file = await withCompany(db, d.companyId, async (s) => {
      const id = c.req.param("id") ?? "";
      const shown = (await today(s, d)).some((t) => t.media.some((m) => m.id === id));
      if (!shown) throw new InputError("That picture or video isn't there any more.", "id");
      return readMedia(s, id);
    });
    // The type came from the bytes when it was stored; nothing a browser sent.
    c.header("Content-Type", file.mime);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "private, max-age=3600");
    return c.body(file.bytes as Uint8Array<ArrayBuffer>);
  });
}
