import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { addDays, isDay, parseTime, readTold } from "@foodcost/roster";
import { cleanDepartment, getDepartments } from "./departments.ts";
import { levelOf, seesLevel, type Level } from "./levels.ts";
import { mediaOf, type MediaView } from "./media.ts";
import { queueTaskPush } from "./notify.ts";
import type { Step } from "./tasks.ts";

/*
 * A task given for a day (ADR 0022): to a person, to a shift, or to whoever of its level is there. What a person
 * sees follows the roster's rule: a task on a shift reaches staff only once the shift is published (it is then
 * read from what staff were told), and a planner sees it from the start.
 */
export interface Viewer {
  /** The level of the signed-in person's role. */
  level: string;
  /** The person in the staff list this login is linked to, if any. */
  staffId: string | null;
  /** Planners (`task write`): see tasks on shifts not published yet and may tick for anyone. */
  plans: boolean;
  /** A shared screen in the kitchen (ADR 0029): it may tick and finish whatever it is shown, also a task given to one person. */
  ticksAll?: boolean;
}
export interface GivenTask {
  id: string;
  taskId: string;
  title: string;
  instructions: string | null;
  level: Level;
  minutes: number | null;
  siteId: string;
  shiftId: string | null;
  staffId: string | null;
  staffName: string | null;
  day: string;
  startMin: number | null;
  /** The department it is for (an id of the business's list), or null. */
  department: string | null;
  departmentName: string | null;
  note: string | null;
  steps: (Step & { done: boolean })[];
  media: MediaView[];
  completedAt: number | null;
  clockOutConfirmedAt: number | null;
  /** Given to this person. */
  mine: boolean;
  /** This person may tick its steps. */
  canTick: boolean;
  /** Every step is ticked and this person may finish it. */
  canComplete: boolean;
}
export interface GiveInput {
  taskId?: unknown;
  siteId?: unknown;
  day?: unknown;
  staffId?: unknown;
  shiftId?: unknown;
  start?: unknown;
  note?: unknown;
  department?: unknown;
}

const doneOf = (json: string): string[] => {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** Gives a task for a day. On a shift it takes the shift's site, day and person, and follows them if the shift moves. */
export async function giveTask(scope: CompanyScope, ctx: ChangeContext, input: GiveInput, now = Date.now()): Promise<string> {
  const task =
    typeof input.taskId === "string"
      ? await scope.selectFrom("tasks").selectAll().where("id", "=", input.taskId).executeTakeFirst()
      : undefined;
  if (!task || task.archived_at != null) throw new InputError("Choose a task from the list.", "taskId");
  let siteId = input.siteId;
  let day = input.day;
  let staffId = input.staffId ?? null;
  let shiftId: string | null = null;
  if (input.shiftId != null && input.shiftId !== "") {
    const shift =
      typeof input.shiftId === "string"
        ? await scope.selectFrom("shifts").select(["id", "site_id", "day", "staff_id"]).where("id", "=", input.shiftId).executeTakeFirst()
        : undefined;
    if (!shift) throw new InputError("That shift isn't on the roster any more.", "shiftId");
    shiftId = shift.id;
    siteId = shift.site_id;
    day = shift.day;
    staffId = shift.staff_id;
  }
  if (!isDay(day)) throw new InputError("Choose a day.", "day");
  const site =
    typeof siteId === "string" ? await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst() : undefined;
  if (!site) throw new InputError("Choose a site.", "siteId");
  if (staffId != null && staffId !== "") {
    const person =
      typeof staffId === "string"
        ? await scope.selectFrom("staff").select("id").where("id", "=", staffId).where("archived_at", "is", null).executeTakeFirst()
        : undefined;
    if (!person) throw new InputError("Choose someone from the staff list.", "staffId");
  } else staffId = null;
  const startMin = input.start == null || input.start === "" ? null : parseTime(input.start, "start");
  if (input.note != null && typeof input.note !== "string") throw new InputError("The note must be text.", "note");
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "task_assignments",
    {
      id,
      task_id: task.id,
      site_id: site.id,
      shift_id: shiftId,
      staff_id: staffId as string | null,
      day,
      start_min: startMin,
      department: await cleanDepartment(scope, input.department),
      note,
      done_steps: "[]",
      completed_at: null,
      completed_by: null,
      clock_out_confirmed_at: null,
      created_at: now,
    },
    `Task ${task.title} on ${day}`,
  );
  await queueTaskPush(scope, id, ctx.userId, now);
  return id;
}

export async function removeAssignment(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = await scope.selectFrom("task_assignments").select(["id", "day"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That task isn't given for that day any more.", "id");
  await deleteRow(scope, ctx, "task_assignments", id, `Task given on ${row.day}`);
}

/**
 * Changes who a task that was given is for, and when it starts: a person, a department, both or neither. Left-out fields stay. A task
 * on a shift keeps the shift's person; a finished task can't change.
 */
export async function changeAssignment(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { staffId?: unknown; department?: unknown; start?: unknown },
): Promise<void> {
  const row = await scope.selectFrom("task_assignments").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That task isn't given for that day any more.", "id");
  if (row.completed_at != null) throw new InputError("That task is already finished.", "id");
  const patch: { staff_id?: string | null; department?: string | null; start_min?: number | null } = {};
  if (input.staffId !== undefined) {
    if (row.shift_id) throw new InputError("This task is on a shift and goes to whoever has the shift.", "staffId");
    if (input.staffId == null || input.staffId === "") patch.staff_id = null;
    else {
      const person =
        typeof input.staffId === "string"
          ? await scope.selectFrom("staff").select("id").where("id", "=", input.staffId).where("archived_at", "is", null).executeTakeFirst()
          : undefined;
      if (!person) throw new InputError("Choose someone from the staff list.", "staffId");
      patch.staff_id = person.id;
    }
  }
  if (input.department !== undefined) patch.department = await cleanDepartment(scope, input.department);
  if (input.start !== undefined) patch.start_min = input.start == null || input.start === "" ? null : parseTime(input.start, "start");
  await updateRow(scope, ctx, "task_assignments", id, patch, `Task given on ${row.day}`);
  if (patch.staff_id && patch.staff_id !== row.staff_id) await queueTaskPush(scope, id, ctx.userId, ctx.now ?? Date.now());
}

/**
 * The tasks of these days that `viewer` sees: those of their level and below, and any given to them, by day and
 * start time. A task on a shift that staff have not been told about is not shown to staff.
 */
export async function listGiven(
  scope: CompanyScope,
  range: { from: string; to: string; siteId?: string | null },
  viewer: Viewer,
): Promise<GivenTask[]> {
  // A task on a shift follows the shift; a moved shift is found by looking a little wider than the days asked.
  const wide = { from: addDays(range.from, -45), to: addDays(range.to, 45) };
  let q = scope.selectFrom("task_assignments").selectAll().where("day", ">=", wide.from).where("day", "<=", wide.to);
  if (range.siteId) q = q.where("site_id", "=", range.siteId);
  const rows = await q.execute();
  if (rows.length === 0) return [];
  const shiftIds = [...new Set(rows.flatMap((r) => (r.shift_id ? [r.shift_id] : [])))];
  const shifts = shiftIds.length
    ? await scope
        .selectFrom("shifts")
        .select(["id", "day", "staff_id", "told", "removed", "start_min", "site_id"])
        .where("id", "in", shiftIds)
        .execute()
    : [];
  const shiftOf = new Map(shifts.map((s) => [s.id, s]));
  const tasks = await scope
    .selectFrom("tasks")
    .selectAll()
    .where("id", "in", [...new Set(rows.map((r) => r.task_id))])
    .execute();
  const taskOf = new Map(tasks.map((t) => [t.id, t]));
  const stepsRows = await scope
    .selectFrom("task_steps")
    .select(["id", "task_id", "position", "text"])
    .where("task_id", "in", [...taskOf.keys()])
    .orderBy("position")
    .execute();
  const media = await mediaOf(scope, [...taskOf.keys()]);
  const people = await scope.selectFrom("staff").select(["id", "display_name"]).execute();
  const nameOf = new Map(people.map((p) => [p.id, p.display_name]));
  const departments = new Map((await getDepartments(scope)).map((d) => [d.id, d.name]));

  const out: GivenTask[] = [];
  for (const r of rows) {
    const task = taskOf.get(r.task_id);
    if (!task) continue;
    let day = r.day;
    let staffId = r.staff_id;
    let start = r.start_min;
    if (r.shift_id) {
      const shift = shiftOf.get(r.shift_id);
      if (shift) {
        if (shift.removed) continue;
        const told = readTold(shift.told);
        if (viewer.plans) {
          day = shift.day;
          staffId = shift.staff_id;
          start = start ?? shift.start_min;
        } else {
          // Staff hear of a shift when it is published; until then its tasks are not theirs to see.
          if (!told) continue;
          day = told.day;
          staffId = told.staffId;
          start = start ?? told.startMin;
        }
      }
    }
    if (day < range.from || day > range.to) continue;
    const mine = viewer.staffId != null && staffId === viewer.staffId;
    if (!mine && !seesLevel(viewer.level, task.level)) continue;
    const done = new Set(doneOf(r.done_steps));
    const steps = stepsRows.filter((s) => s.task_id === r.task_id).map((s) => ({ id: s.id, text: s.text, done: done.has(s.id) }));
    const open = r.completed_at == null;
    const canTick = open && (viewer.plans || mine || staffId == null || viewer.ticksAll === true);
    out.push({
      id: r.id,
      taskId: r.task_id,
      title: task.title,
      instructions: task.instructions,
      level: levelOf(task.level),
      minutes: task.minutes,
      siteId: r.site_id,
      shiftId: r.shift_id,
      staffId,
      staffName: staffId ? (nameOf.get(staffId) ?? null) : null,
      day,
      startMin: start,
      department: r.department,
      departmentName: r.department ? (departments.get(r.department) ?? null) : null,
      note: r.note,
      steps,
      media: media.get(r.task_id) ?? [],
      completedAt: r.completed_at,
      clockOutConfirmedAt: r.clock_out_confirmed_at,
      mine,
      canTick,
      canComplete: canTick && steps.every((s) => s.done),
    });
  }
  return out.sort(
    (a, b) =>
      a.day.localeCompare(b.day) || (a.startMin ?? 1e9) - (b.startMin ?? 1e9) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  );
}

async function one(scope: CompanyScope, id: string, viewer: Viewer): Promise<GivenTask> {
  const row = await scope.selectFrom("task_assignments").select(["id", "day"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That task isn't given for that day any more.", "id");
  const found = (await listGiven(scope, { from: addDays(row.day, -45), to: addDays(row.day, 45) }, viewer)).find((g) => g.id === id);
  if (!found) throw new InputError("That task isn't one you can see.", "id");
  return found;
}

export async function getGiven(scope: CompanyScope, id: string, viewer: Viewer): Promise<GivenTask> {
  return one(scope, id, viewer);
}

/** Ticks a step, or takes the tick off. Not through the change history: it is something that was done, not an edit. */
export async function tickStep(
  scope: CompanyScope,
  input: { id: string; stepId: string; done: boolean },
  viewer: Viewer,
): Promise<GivenTask> {
  const g = await one(scope, input.id, viewer);
  if (g.completedAt != null) throw new InputError("That task is complete. Its steps can't be changed.", "id");
  if (!g.canTick) throw new InputError("That task is not given to you.", "id");
  if (!g.steps.some((s) => s.id === input.stepId)) throw new InputError("That step isn't part of this task.", "stepId");
  const done = new Set(g.steps.filter((s) => s.done).map((s) => s.id));
  if (input.done) done.add(input.stepId);
  else done.delete(input.stepId);
  await scope
    .updateTable("task_assignments")
    .set({ done_steps: JSON.stringify(g.steps.filter((s) => done.has(s.id)).map((s) => s.id)) })
    .where("id", "=", input.id)
    .execute();
  return one(scope, input.id, viewer);
}

/** Finishes a task once every step is ticked, and writes it to the log (a `task.completed` event). */
export async function completeTask(
  scope: CompanyScope,
  input: { id: string; userId: string | null; deviceId?: string | null },
  viewer: Viewer,
  now = Date.now(),
): Promise<GivenTask> {
  const g = await one(scope, input.id, viewer);
  if (g.completedAt != null) return g;
  if (!g.canTick) throw new InputError("That task is not given to you.", "id");
  if (!g.steps.every((s) => s.done)) throw new InputError("Tick every step before completing the task.", "steps");
  await scope.updateTable("task_assignments").set({ completed_at: now, completed_by: input.userId }).where("id", "=", input.id).execute();
  await scope
    .insertInto("events", {
      id: crypto.randomUUID(),
      site_id: g.siteId,
      // A task finished on a wall screen names the screen: nobody is signed in there.
      device_id: input.deviceId ?? null,
      device_seq: null,
      user_id: input.userId,
      type: "task.completed",
      business_date: g.day,
      training: 0,
      payload: JSON.stringify({
        assignmentId: g.id,
        taskId: g.taskId,
        title: g.title,
        day: g.day,
        staffId: g.staffId,
        shiftId: g.shiftId,
        steps: g.steps.map((s) => s.text),
      }),
      at: now,
      recorded_at: now,
    })
    .execute();
  return one(scope, input.id, viewer);
}

/** Tasks a person has not completed on the days of a shift; what clock-out will ask about (Phase 4). */
export async function openTasksOf(scope: CompanyScope, staffId: string, day: string, viewer: Viewer): Promise<GivenTask[]> {
  return (await listGiven(scope, { from: day, to: day }, { ...viewer, staffId })).filter((g) => g.mine && g.completedAt == null);
}

/**
 * At clock-out the person says whether the tasks still open for the day were carried out. "Yes" is written on each
 * of those assignments (`clock_out_confirmed_at`); "no" writes nothing and the tasks stay open for a manager to see.
 * Returns how many assignments it was written on.
 */
export async function confirmClockOut(
  scope: CompanyScope,
  staffId: string,
  day: string,
  viewer: Viewer,
  now = Date.now(),
): Promise<number> {
  const open = await openTasksOf(scope, staffId, day, viewer);
  const unmarked = open.filter((t) => t.clockOutConfirmedAt == null);
  if (unmarked.length === 0) return 0;
  await scope
    .updateTable("task_assignments")
    .set({ clock_out_confirmed_at: now })
    .where(
      "id",
      "in",
      unmarked.map((t) => t.id),
    )
    .execute();
  return unmarked.length;
}

/** Whether a picture or video of this task may be opened: the viewer's level reaches it, or it is given to them. */
export async function mayOpenMedia(scope: CompanyScope, taskId: string, viewer: Viewer): Promise<boolean> {
  const task = await scope.selectFrom("tasks").select("level").where("id", "=", taskId).executeTakeFirst();
  if (!task) return false;
  if (seesLevel(viewer.level, task.level)) return true;
  if (!viewer.staffId) return false;
  const given = await scope.selectFrom("task_assignments").select(["staff_id", "shift_id"]).where("task_id", "=", taskId).execute();
  const shiftIds = given.flatMap((g) => (g.shift_id ? [g.shift_id] : []));
  const shifts = shiftIds.length ? await scope.selectFrom("shifts").select(["staff_id"]).where("id", "in", shiftIds).execute() : [];
  return given.some((g) => g.staff_id === viewer.staffId) || shifts.some((x) => x.staff_id === viewer.staffId);
}
