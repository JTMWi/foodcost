import type { Context, Hono } from "hono";
import { InputError, type CompanyScope } from "@foodcost/db";
import { rangeOf, staffOfUser } from "@foodcost/roster";
import {
  changeAssignment,
  completeTask,
  createRepeat,
  createTask,
  getDepartments,
  getGiven,
  giveTask,
  listGiven,
  listRepeats,
  listTasks,
  mayOpenMedia,
  putMedia,
  readMedia,
  removeAssignment,
  removeMedia,
  removeRepeat,
  removeTask,
  setDepartments,
  tickStep,
  updateRepeat,
  updateTask,
  type GiveInput,
  type RepeatInput,
  type TaskInput,
  type Viewer,
} from "@foodcost/tasks";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Tasks, an add-on of shift planning (ADR 0022). Everyone who signs in sees the tasks of their level and below, and
 * ticks and completes the ones given to them; the library and giving tasks out are `task write` (managers, admins and
 * owners). The routes close when the business has switched the add-on off (`app-routes.ts`).
 */
export function taskRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, changeContext } = k;

  const viewerOf = async (c: Context<Env>, s: CompanyScope): Promise<Viewer> => ({
    level: c.get("member").access.taskLevel,
    staffId: (await staffOfUser(s, c.get("member").userId))?.id ?? null,
    plans: allowed(c, "task", "write"),
  });

  /* ---- the library ---- */
  app.get("/tasks/library", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const level = c.get("member").access.taskLevel;
    return c.json({ level, tasks: await run(c, (s) => listTasks(s, { viewer: level, archived: c.req.query("archived") === "1" })) });
  });
  app.post("/tasks/library", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<TaskInput>(c);
    const ctx = changeContext(c);
    const task = await run(c, (s) => createTask(s, ctx, c.get("member").access.taskLevel, input));
    return c.json({ task, batchId: ctx.batchId }, 201);
  });
  app.put("/tasks/library/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<TaskInput>(c);
    const ctx = changeContext(c);
    const task = await run(c, (s) => updateTask(s, ctx, c.get("member").access.taskLevel, c.req.param("id"), input));
    return c.json({ task, batchId: ctx.batchId });
  });
  app.delete("/tasks/library/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const ctx = changeContext(c);
    const done = await run(c, (s) => removeTask(s, ctx, c.get("member").access.taskLevel, c.req.param("id")));
    return c.json({ ...done, batchId: ctx.batchId });
  });

  /* ---- pictures and videos: the raw file as the body, its name in X-File-Name (URL-encoded) ---- */
  app.put("/tasks/library/:id/media", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const said = Number(c.req.header("content-length"));
    if (said > 20 * 1024 * 1024) throw new InputError("That file is larger than 20 MB. Save it smaller.", "file");
    let name = "";
    try {
      name = decodeURIComponent(c.req.header("x-file-name") ?? "");
    } catch {
      // A name that can't be read: the file gets a plain one.
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    return c.json({ media: await run(c, (s) => putMedia(s, { taskId: c.req.param("id"), name, bytes })) }, 201);
  });
  app.get("/tasks/media/:id", async (c) => {
    const file = await run(c, async (s) => {
      const f = await readMedia(s, c.req.param("id"));
      if (!(await mayOpenMedia(s, f.task_id, await viewerOf(c, s))))
        throw new InputError("That picture or video isn't there any more.", "id");
      return f;
    });
    // The type came from the bytes; nothing the browser sent. Only these types are ever stored.
    c.header("Content-Type", file.mime);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "private, max-age=3600");
    return c.body(file.bytes as Uint8Array<ArrayBuffer>);
  });
  app.delete("/tasks/media/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    await run(c, (s) => removeMedia(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  /* ---- giving tasks out ---- */
  app.post("/tasks/assignments", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<GiveInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => giveTask(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  // Who a given task is for, and when it starts: a person, a department, both or neither.
  app.put("/tasks/assignments/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<{ staffId?: unknown; department?: unknown; start?: unknown }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => changeAssignment(s, ctx, c.req.param("id"), input));
    return c.json({ ok: true, batchId: ctx.batchId });
  });
  // The departments a task can be given to: anyone who sees tasks reads the list, planners change it.
  app.get("/tasks/departments", async (c) => c.json({ departments: await run(c, (s) => getDepartments(s)) }));
  app.put("/tasks/departments", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<{ departments?: unknown }>(c);
    return c.json({ departments: await run(c, (s) => setDepartments(s, input.departments)) });
  });
  app.delete("/tasks/assignments/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => removeAssignment(s, ctx, c.req.param("id")));
    return c.json({ ok: true, batchId: ctx.batchId });
  });

  /* ---- tasks that come back by themselves ---- */
  app.get("/tasks/repeats", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    return c.json({ repeats: await run(c, (s) => listRepeats(s)) });
  });
  app.post("/tasks/repeats", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<RepeatInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => createRepeat(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/tasks/repeats/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const input = await body<RepeatInput>(c);
    const ctx = changeContext(c);
    await run(c, (s) => updateRepeat(s, ctx, c.req.param("id"), input));
    return c.json({ ok: true, batchId: ctx.batchId });
  });
  app.delete("/tasks/repeats/:id", async (c) => {
    if (!allowed(c, "task", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => removeRepeat(s, ctx, c.req.param("id")));
    return c.json({ ok: true, batchId: ctx.batchId });
  });

  /* ---- what people see and do ---- */
  app.get("/tasks/day", async (c) => {
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const siteId = c.req.query("siteId") || null;
    return c.json(
      await run(c, async (s) => {
        const viewer = await viewerOf(c, s);
        return { from, to, me: viewer, tasks: await listGiven(s, { from, to, siteId }, viewer) };
      }),
    );
  });
  app.get("/tasks/assignments/:id", async (c) =>
    c.json({ task: await run(c, async (s) => getGiven(s, c.req.param("id"), await viewerOf(c, s))) }),
  );
  app.put("/tasks/assignments/:id/steps/:stepId", async (c) => {
    const input = await body<{ done?: unknown }>(c);
    if (typeof input.done !== "boolean") throw new InputError("Say whether the step is done.", "done");
    const task = await run(c, async (s) =>
      tickStep(s, { id: c.req.param("id"), stepId: c.req.param("stepId"), done: input.done as boolean }, await viewerOf(c, s)),
    );
    return c.json({ task });
  });
  app.post("/tasks/assignments/:id/complete", async (c) => {
    const task = await run(c, async (s) =>
      completeTask(s, { id: c.req.param("id"), userId: c.get("member").userId }, await viewerOf(c, s)),
    );
    return c.json({ task });
  });

  /** The signed-in person's own tasks, for their shifts and agenda. */
  app.get("/my/tasks", async (c) => {
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    return c.json(
      await run(c, async (s) => {
        const viewer = await viewerOf(c, s);
        if (!viewer.staffId) return { tasks: [] };
        // Only theirs, and read as staff read it: nothing on a shift that was not published.
        return { tasks: (await listGiven(s, { from, to }, { ...viewer, plans: false })).filter((t) => t.mine) };
      }),
    );
  });
}
