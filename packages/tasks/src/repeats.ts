import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { addDays, isDay, localOf, parseTime } from "@foodcost/roster";
import { giveTask } from "./assign.ts";
import { cleanDepartment } from "./departments.ts";

/*
 * Tasks that come back by themselves (migration 0082): the opening, closing and cleaning lists. A rule names a task, a site, perhaps a
 * department and a time, and how often: every day, on chosen weekdays, or on one day of the month (1 to 28, so every month has it). A
 * timer calls `makeRepeatedTasks` and each rule that is due gets that day's task, given like any other (`giveTask`): the same list, the
 * same ticking, the same "who and when" on finish. `last_made_day` keeps a day from being made twice, and a day already gone is never
 * made late: a server that was off for a week does not give out a week of closing lists.
 */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const REPEATS = ["daily", "weekly", "monthly"] as const;
export type Repeat = (typeof REPEATS)[number];
const MAX_RULES = 100;

export interface RepeatRule {
  repeat: Repeat;
  weekdays: Weekday[];
  monthDay: number | null;
  startsOn: string;
  until: string | null;
}
export interface RepeatView extends RepeatRule {
  id: string;
  taskId: string;
  taskTitle: string;
  taskArchived: boolean;
  siteId: string;
  department: string | null;
  startMin: number | null;
  lastMadeDay: string | null;
}
export interface RepeatInput {
  taskId?: unknown;
  siteId?: unknown;
  department?: unknown;
  start?: unknown;
  repeat?: unknown;
  weekdays?: unknown;
  monthDay?: unknown;
  startsOn?: unknown;
  until?: unknown;
}

/** The weekday of an ISO date. */
export function weekdayOf(day: string): Weekday {
  return WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
}
/** Whether a rule makes a task on a day. Pure. */
export function dueOn(rule: RepeatRule, day: string): boolean {
  if (day < rule.startsOn || (rule.until != null && day > rule.until)) return false;
  if (rule.repeat === "daily") return true;
  if (rule.repeat === "weekly") return rule.weekdays.includes(weekdayOf(day));
  return Number(day.slice(8, 10)) === rule.monthDay;
}

const listOf = (v: string | null): Weekday[] => WEEKDAYS.filter((d) => (v ?? "").split(",").includes(d));

/** Reads and checks what a person typed. `startsOn` defaults to the day given. */
function clean(input: RepeatInput, today: string) {
  const repeat = REPEATS.find((r) => r === input.repeat);
  if (!repeat) throw new InputError("Choose how often: every day, on some weekdays, or on one day of the month.", "repeat");
  let weekdays: string | null = null;
  if (repeat === "weekly") {
    if (!Array.isArray(input.weekdays) || input.weekdays.some((d) => !WEEKDAYS.includes(d as Weekday)))
      throw new InputError("Choose the weekdays from the list.", "weekdays");
    const picked = WEEKDAYS.filter((d) => (input.weekdays as string[]).includes(d));
    if (!picked.length) throw new InputError("Choose at least one weekday.", "weekdays");
    weekdays = picked.join(",");
  }
  let monthDay: number | null = null;
  if (repeat === "monthly") {
    const n = input.monthDay;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 28)
      throw new InputError("Choose a day of the month from 1 to 28, so that every month has it.", "monthDay");
    monthDay = n;
  }
  const startsOn = input.startsOn == null || input.startsOn === "" ? today : input.startsOn;
  if (!isDay(startsOn)) throw new InputError("Choose the day it starts.", "startsOn");
  const until = input.until == null || input.until === "" ? null : input.until;
  if (until != null && (!isDay(until) || until < startsOn)) throw new InputError("The last day can't be before the first.", "until");
  const startMin = input.start == null || input.start === "" ? null : parseTime(input.start, "start");
  return { repeat, weekdays, month_day: monthDay, starts_on: startsOn as string, until: until as string | null, start_min: startMin };
}

async function viewOf(scope: CompanyScope): Promise<RepeatView[]> {
  const rows = await scope
    .selectFrom("task_repeats")
    .innerJoin("tasks", "tasks.id", "task_repeats.task_id")
    .select([
      "task_repeats.id as id",
      "task_repeats.task_id as task_id",
      "tasks.title as title",
      "tasks.archived_at as archived_at",
      "task_repeats.site_id as site_id",
      "task_repeats.department as department",
      "task_repeats.start_min as start_min",
      "task_repeats.repeat as repeat",
      "task_repeats.weekdays as weekdays",
      "task_repeats.month_day as month_day",
      "task_repeats.starts_on as starts_on",
      "task_repeats.until as until",
      "task_repeats.last_made_day as last_made_day",
    ])
    .orderBy("tasks.title")
    .orderBy("task_repeats.id")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    taskTitle: r.title,
    taskArchived: r.archived_at != null,
    siteId: r.site_id,
    department: r.department,
    startMin: r.start_min,
    repeat: r.repeat as Repeat,
    weekdays: listOf(r.weekdays),
    monthDay: r.month_day,
    startsOn: r.starts_on,
    until: r.until,
    lastMadeDay: r.last_made_day,
  }));
}
export const listRepeats = (scope: CompanyScope): Promise<RepeatView[]> => viewOf(scope);

async function checkTaskAndSite(scope: CompanyScope, input: RepeatInput, now: number) {
  const task =
    typeof input.taskId === "string"
      ? await scope.selectFrom("tasks").select(["id", "title", "archived_at"]).where("id", "=", input.taskId).executeTakeFirst()
      : undefined;
  if (!task || task.archived_at != null) throw new InputError("Choose a task from the list.", "taskId");
  const site =
    typeof input.siteId === "string"
      ? await scope.selectFrom("sites").select(["id", "time_zone"]).where("id", "=", input.siteId).executeTakeFirst()
      : undefined;
  if (!site) throw new InputError("Choose a site.", "siteId");
  return { task, site, today: localOf(now, site.time_zone).day };
}

export async function createRepeat(scope: CompanyScope, ctx: ChangeContext, input: RepeatInput): Promise<string> {
  const { task, site, today } = await checkTaskAndSite(scope, input, ctx.now ?? Date.now());
  const count = await scope.selectFrom("task_repeats").select("id").execute();
  if (count.length >= MAX_RULES)
    throw new InputError(`Keep it to ${MAX_RULES} repeating tasks.`, undefined, {
      key: "Keep it to {{MAX}} repeating tasks.",
      values: { MAX: MAX_RULES },
    });
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "task_repeats",
    {
      id,
      task_id: task.id,
      site_id: site.id,
      department: await cleanDepartment(scope, input.department),
      ...clean(input, today),
      last_made_day: null,
      created_at: ctx.now ?? Date.now(),
    },
    `Repeating task ${task.title}`,
  );
  return id;
}

export async function updateRepeat(scope: CompanyScope, ctx: ChangeContext, id: string, input: RepeatInput): Promise<void> {
  const row = await scope.selectFrom("task_repeats").select("id").where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That repeating task is gone.");
  const { task, site, today } = await checkTaskAndSite(scope, input, ctx.now ?? Date.now());
  await updateRow(
    scope,
    ctx,
    "task_repeats",
    id,
    { task_id: task.id, site_id: site.id, department: await cleanDepartment(scope, input.department), ...clean(input, today) },
    `Repeating task ${task.title}`,
  );
}

/** Takes the rule away. The tasks it already made stay. */
export async function removeRepeat(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = await scope.selectFrom("task_repeats").select("id").where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That repeating task is gone.");
  await deleteRow(scope, ctx, "task_repeats", id, "Repeating task removed");
}

/**
 * Makes the tasks that are due: for each rule, today on its site's calendar and tomorrow (so the closing list is there when the day
 * starts). A day is made once; a rule whose task was archived makes nothing. Returns how many tasks were made.
 */
export async function makeRepeatedTasks(scope: CompanyScope, ctx: ChangeContext, now = Date.now()): Promise<number> {
  const rules = await scope.selectFrom("task_repeats").selectAll().execute();
  if (!rules.length) return 0;
  const zones = new Map((await scope.selectFrom("sites").select(["id", "time_zone"]).execute()).map((s) => [s.id, s.time_zone] as const));
  let made = 0;
  for (const r of rules) {
    const zone = zones.get(r.site_id);
    if (!zone) continue;
    await scope.lock(`repeat:${r.id}`);
    const fresh = await scope.selectFrom("task_repeats").select("last_made_day").where("id", "=", r.id).executeTakeFirst();
    if (!fresh) continue;
    const task = await scope.selectFrom("tasks").select("archived_at").where("id", "=", r.task_id).executeTakeFirst();
    if (!task || task.archived_at != null) continue;
    const today = localOf(now, zone).day;
    let last = fresh.last_made_day;
    const rule: RepeatRule = {
      repeat: r.repeat as Repeat,
      weekdays: listOf(r.weekdays),
      monthDay: r.month_day,
      startsOn: r.starts_on,
      until: r.until,
    };
    for (const day of [today, addDays(today, 1)]) {
      if (last != null && day <= last) continue;
      if (dueOn(rule, day)) {
        await giveTask(
          scope,
          ctx,
          {
            taskId: r.task_id,
            siteId: r.site_id,
            day,
            start: r.start_min == null ? null : minutesText(r.start_min),
            department: r.department,
          },
          now,
        );
        made++;
      }
      last = day;
    }
    if (last !== fresh.last_made_day) await scope.updateTable("task_repeats").set({ last_made_day: last }).where("id", "=", r.id).execute();
  }
  return made;
}
const minutesText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
