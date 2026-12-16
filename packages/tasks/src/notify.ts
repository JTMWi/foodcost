import { InputError, type CompanyScope } from "@foodcost/db";
import { queuePush, S } from "@foodcost/push";
import { addDays, firstName, FRESH_MIN, momentOf, personInReach, readTold, said, tellStaff, type PushPlanner } from "@foodcost/roster";

/*
 * A notification on the phone for a task someone was given (ADR 0033, phase 2). Only once the person can see the
 * task: a task on a shift follows the shift, and staff only see shifts they were told about, so a task on a shift
 * that is still a draft says nothing (the publish tells them about the shift). The words are the day only: a task's
 * name is whatever a planner typed, and a locked screen shows it to anyone.
 */
export async function queueTaskPush(
  scope: CompanyScope,
  assignmentId: string,
  byUserId: string | null,
  now = Date.now(),
): Promise<boolean> {
  const row = await scope
    .selectFrom("task_assignments")
    .select(["id", "staff_id", "shift_id", "day", "completed_at"])
    .where("id", "=", assignmentId)
    .executeTakeFirst();
  if (!row || !row.staff_id || row.completed_at != null) return false;
  let day = row.day;
  if (row.shift_id) {
    const shift = await scope.selectFrom("shifts").select(["told", "removed"]).where("id", "=", row.shift_id).executeTakeFirst();
    const told = shift ? readTold(shift.told) : null;
    if (!shift || shift.removed || !told || told.staffId !== row.staff_id) return false;
    day = told.day;
  }
  return tellStaff(
    scope,
    row.staff_id,
    "task",
    {
      ...said(S("New task"), S("You have a task for {{date}}.", { date: day })),
      key: `task:${row.id}:${row.staff_id}`,
      tag: `task:${row.id}`.slice(0, 60),
      url: "/shifts/#tasks",
    },
    now,
    byUserId,
  );
}

/** How long after a task became late it is still told (the same half hour as the other timed notifications). */
const FRESH_MS = FRESH_MIN * 60_000;
/*
 * The room a task needs besides its own time (John, 2026-12-15): a task has to be started while its time plus this
 * many minutes still fits before the end of the person's shift. A choice of the business, 30 until it says otherwise.
 */
export const LATE_KEY = "tasks.lateMinutes";
export const LATE_TASK_DEFAULT = 15;
export const LATE_TASK_MAX = 240;
export async function taskLateMinutes(scope: CompanyScope): Promise<number> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", LATE_KEY).executeTakeFirst();
  const n = row ? Number(row.value) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= LATE_TASK_MAX ? n : LATE_TASK_DEFAULT;
}
export async function setTaskLateMinutes(scope: CompanyScope, raw: unknown, now = Date.now()): Promise<number> {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > LATE_TASK_MAX)
    throw new InputError(`Give a whole number of minutes from 0 to ${LATE_TASK_MAX}.`, "taskLateMinutes", {
      key: "Give a whole number of minutes from 0 to {{LATE_TASK_MAX}}.",
      values: { LATE_TASK_MAX },
    });
  await scope
    .insertInto("company_settings", { key: LATE_KEY, value: String(raw), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(raw), updated_at: now }))
    .execute();
  return raw;
}
/** How many steps of a given task are ticked. */
const doneOf = (json: string): number => {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.length : 0;
  } catch {
    return 0;
  }
};
/**
 * A late task (ADR 0033, phase 3; the rule is John's, 2026-12-15), to the person it was given to and to the planners
 * who plan that person. A task nobody began (no step ticked) is late in two ways, each told once:
 * - "not started": its planned start (the start typed on the task) has passed;
 * - "start now": the time it takes plus the business's margin (`taskLateMinutes`) no longer fits before the end of
 *   the person's shift, so it has to be started now to be finished in time. The shift is the one the task is on, or
 *   the person's last one at that site that day; a task that does not say how long it takes counts as the margin
 *   alone. Without a shift there is no such moment.
 * Only tasks the person can see, as in `queueTaskPush`.
 */
export async function queueLateTaskPushes(scope: CompanyScope, planners: readonly PushPlanner[], now = Date.now()): Promise<number> {
  const today = new Date(now).toISOString().slice(0, 10);
  const rows = await scope
    .selectFrom("task_assignments")
    .select(["id", "task_id", "site_id", "shift_id", "staff_id", "day", "start_min", "done_steps"])
    .where("completed_at", "is", null)
    .where("staff_id", "is not", null)
    .where("day", ">=", addDays(today, -1))
    .where("day", "<=", addDays(today, 1))
    .execute();
  if (rows.length === 0) return 0;
  const margin = await taskLateMinutes(scope);
  const zones = new Map((await scope.selectFrom("sites").select(["id", "time_zone"]).execute()).map((s) => [s.id, s.time_zone] as const));
  const told = (
    await scope
      .selectFrom("shifts")
      .select(["id", "told", "removed"])
      .where("told", "is not", null)
      .where("day", ">=", addDays(today, -8))
      .where("day", "<=", addDays(today, 8))
      .execute()
  ).flatMap((r) => {
    const t = readTold(r.told);
    return t && !r.removed ? [{ id: r.id, ...t }] : [];
  });
  let queued = 0;
  for (const row of rows) {
    const staffId = row.staff_id!;
    const zone = zones.get(row.site_id) ?? "UTC";
    let day = row.day;
    let shiftEnd: number | null = null;
    if (row.shift_id) {
      const shift = told.find((t) => t.id === row.shift_id);
      if (!shift || shift.staffId !== staffId) continue; // not theirs to see (yet)
      day = shift.day;
      shiftEnd = shift.endMin;
    } else {
      const mine = told.filter((t) => t.staffId === staffId && t.day === row.day && t.siteId === row.site_id);
      if (mine.length) shiftEnd = Math.max(...mine.map((t) => t.endMin));
    }
    // Both ways are about a task nobody began: once a step is ticked the person is at it.
    if (doneOf(row.done_steps) > 0) continue;
    const takes = (await scope.selectFrom("tasks").select("minutes").where("id", "=", row.task_id).executeTakeFirst())?.minutes ?? 0;
    const moments: { what: "start" | "now"; at: number }[] = [];
    if (row.start_min != null) moments.push({ what: "start", at: momentOf(day, row.start_min, zone) });
    if (shiftEnd != null) moments.push({ what: "now", at: momentOf(day, shiftEnd - takes - margin, zone) });
    // One at a time: when both are fresh, the later one is the news.
    const due = moments
      .filter((m) => now >= m.at && now < m.at + FRESH_MS)
      .sort((x, y) => x.at - y.at)
      .at(-1);
    if (!due) continue;
    const person = await scope.selectFrom("staff").select(["display_name", "user_id"]).where("id", "=", staffId).executeTakeFirst();
    const title = S(due.what === "start" ? "Task not started" : "Start your task now");
    const mine = S(
      due.what === "start"
        ? "A task of {{date}} has not been started."
        : "A task of {{date}} has to be started now to be finished before your shift ends.",
      { date: day },
    );
    const theirs = S(
      due.what === "start"
        ? "{{name}} has a task of {{date}} that has not been started."
        : "{{name}} has a task of {{date}} that has to be started now to be finished before the shift ends.",
      { name: firstName(person?.display_name ?? ""), date: day },
    );
    const tag = `tasklate:${row.id}`.slice(0, 60);
    const key = (who: string) => `tasklate:${row.id}:${due.what}:${due.at}:${who}`;
    if (await tellStaff(scope, staffId, "tasklate", { ...said(title, mine), key: key("me"), tag, url: "/shifts/#tasks" }, now)) queued++;
    for (const planner of planners) {
      if (planner.userId === person?.user_id || !(await personInReach(scope, planner.reach, staffId))) continue;
      const ok = await queuePush(
        scope,
        {
          userId: planner.userId,
          kind: "tasklate",
          ...said(due.what === "start" ? title : S("Task not started"), theirs),
          url: "/shifts/#tasks",
          key: key(planner.userId),
          tag,
        },
        now,
      );
      if (ok) queued++;
    }
  }
  return queued;
}
