import type { CompanyScope } from "@foodcost/db";
import { pushDay, readTold, tellStaff } from "@foodcost/roster";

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
      title: "New task",
      body: `You have a task for ${pushDay(day)}.`,
      key: `task:${row.id}:${row.staff_id}`,
      tag: `task:${row.id}`.slice(0, 60),
      url: "/shifts/#tasks",
    },
    now,
    byUserId,
  );
}
