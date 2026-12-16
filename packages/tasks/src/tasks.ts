import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { levelOf, seesLevel, type Level } from "./levels.ts";
import { mediaOf, type MediaView } from "./media.ts";

/*
 * The standard tasks of a business (ADR 0022): a title, instructions, the steps to tick, how long it takes and the
 * lowest level that sees it. Planners make and change them (`task write`); what people see of a task given to them is
 * in `assign.ts`.
 */
export interface Step {
  id: string;
  text: string;
}
export interface TaskView {
  id: string;
  title: string;
  instructions: string | null;
  level: Level;
  minutes: number | null;
  /** The recipe this task was made from, when it was (stage 2). Just an id: this package knows no recipes. */
  recipeId: string | null;
  /** The steps of the recipe this covers, from 0 and inclusive; null when it is the whole recipe. */
  recipePart: { from: number; to: number } | null;
  archived: boolean;
  steps: Step[];
  media: MediaView[];
}
export interface TaskInput {
  title?: unknown;
  instructions?: unknown;
  level?: unknown;
  minutes?: unknown;
  recipeId?: unknown;
  recipePart?: { from: number; to: number } | null;
  /** The steps in order; one with an id of this task keeps it (and its ticks), one without is new. */
  steps?: unknown;
}

export const MAX_STEPS = 50;

const clean = (raw: unknown, field: string, max: number, what: string): string | null => {
  if (raw == null) return null;
  if (typeof raw !== "string") throw new InputError(`${what} must be text.`, field, { key: "{{what}} must be text.", values: { what } });
  const v = raw.trim();
  if (v.length > max)
    throw new InputError(`${what} can be at most ${max} characters.`, field, {
      key: "{{what}} can be at most {{max}} characters.",
      values: { what, max },
    });
  return v || null;
};

function minutesOf(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "string" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 1440)
    throw new InputError("Minutes is a whole number from 1 to 1440.", "minutes");
  return n;
}

function recipeIdOf(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string" || raw.length > 100) throw new InputError("The recipe isn't valid.", "recipeId");
  return raw;
}

function stepsOf(raw: unknown): { id: string | null; text: string }[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw)) throw new InputError("The steps must be a list.", "steps");
  if (raw.length > MAX_STEPS)
    throw new InputError(`A task can have ${MAX_STEPS} steps.`, "steps", {
      key: "A task can have {{MAX_STEPS}} steps.",
      values: { MAX_STEPS },
    });
  const out: { id: string | null; text: string }[] = [];
  for (const s of raw) {
    const text = clean(typeof s === "string" ? s : (s as { text?: unknown } | null)?.text, "steps", 300, "A step");
    if (!text) continue; // a blank line is not a step
    const id = typeof s === "object" && s !== null && typeof (s as { id?: unknown }).id === "string" ? (s as { id: string }).id : null;
    out.push({ id, text });
  }
  return out;
}

async function viewsOf(
  scope: CompanyScope,
  rows: {
    id: string;
    title: string;
    instructions: string | null;
    level: string;
    minutes: number | null;
    recipe_id: string | null;
    recipe_from_step: number | null;
    recipe_to_step: number | null;
    archived_at: number | null;
  }[],
) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const steps = await scope
    .selectFrom("task_steps")
    .select(["id", "task_id", "position", "text"])
    .where("task_id", "in", ids)
    .orderBy("position")
    .execute();
  const media = await mediaOf(scope, ids);
  return rows.map((r): TaskView => ({
    id: r.id,
    title: r.title,
    instructions: r.instructions,
    level: levelOf(r.level),
    minutes: r.minutes,
    recipeId: r.recipe_id,
    recipePart: r.recipe_from_step != null && r.recipe_to_step != null ? { from: r.recipe_from_step, to: r.recipe_to_step } : null,
    archived: r.archived_at != null,
    steps: steps.filter((s) => s.task_id === r.id).map((s) => ({ id: s.id, text: s.text })),
    media: media.get(r.id) ?? [],
  }));
}

/** The tasks a person at `viewer` level may see, by title. Archived ones only when asked for. */
export async function listTasks(scope: CompanyScope, opts: { viewer: string; archived?: boolean }): Promise<TaskView[]> {
  let q = scope.selectFrom("tasks").selectAll().orderBy("title").orderBy("id");
  if (!opts.archived) q = q.where("archived_at", "is", null);
  const rows = (await q.execute()).filter((r) => seesLevel(opts.viewer, r.level));
  return viewsOf(scope, rows);
}

export async function getTask(scope: CompanyScope, id: string, viewer: string): Promise<TaskView> {
  const row = await scope.selectFrom("tasks").selectAll().where("id", "=", id).executeTakeFirst();
  if (!row || !seesLevel(viewer, row.level)) throw new InputError("That task isn't in the list any more.", "id");
  return (await viewsOf(scope, [row]))[0]!;
}

function checkLevel(viewer: string, level: Level) {
  if (!seesLevel(viewer, level)) throw new InputError("You can make tasks for your own level and the ones below it.", "level");
}

export async function createTask(
  scope: CompanyScope,
  ctx: ChangeContext,
  viewer: string,
  input: TaskInput,
  now = Date.now(),
): Promise<TaskView> {
  const title = clean(input.title, "title", 120, "The title");
  if (!title) throw new InputError("Give the task a title.", "title");
  const level = levelOf(input.level);
  checkLevel(viewer, level);
  const steps = stepsOf(input.steps) ?? [];
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "tasks",
    {
      id,
      title,
      instructions: clean(input.instructions, "instructions", 4000, "The instructions"),
      level,
      minutes: minutesOf(input.minutes),
      recipe_id: recipeIdOf(input.recipeId),
      recipe_from_step: input.recipePart?.from ?? null,
      recipe_to_step: input.recipePart?.to ?? null,
      archived_at: null,
      created_at: now,
    },
    `Task ${title}`,
  );
  for (const [position, s] of steps.entries())
    await createRow(scope, ctx, "task_steps", { id: crypto.randomUUID(), task_id: id, position, text: s.text }, `Step of ${title}`);
  return getTask(scope, id, viewer);
}

export async function updateTask(scope: CompanyScope, ctx: ChangeContext, viewer: string, id: string, input: TaskInput): Promise<TaskView> {
  const before = await getTask(scope, id, viewer);
  const patch: { title?: string; instructions?: string | null; level?: string; minutes?: number | null; recipe_id?: string | null } = {};
  if (input.title !== undefined) {
    const title = clean(input.title, "title", 120, "The title");
    if (!title) throw new InputError("Give the task a title.", "title");
    patch.title = title;
  }
  if (input.instructions !== undefined) patch.instructions = clean(input.instructions, "instructions", 4000, "The instructions");
  if (input.level !== undefined) {
    const level = levelOf(input.level);
    checkLevel(viewer, level);
    patch.level = level;
  }
  if (input.minutes !== undefined) patch.minutes = minutesOf(input.minutes);
  if (input.recipeId !== undefined) patch.recipe_id = recipeIdOf(input.recipeId);
  await updateRow(scope, ctx, "tasks", id, patch, `Task ${patch.title ?? before.title}`);

  const steps = stepsOf(input.steps);
  if (steps) {
    const kept = new Map(before.steps.map((s, i) => [s.id, { s, i }]));
    const seen = new Set<string>();
    // Only the steps that changed are written: same text in the same place is left alone.
    for (const [position, s] of steps.entries()) {
      const was = s.id ? kept.get(s.id) : undefined;
      if (was && !seen.has(was.s.id)) {
        seen.add(was.s.id);
        await updateRow(scope, ctx, "task_steps", was.s.id, { text: s.text, position }, `Step of ${before.title}`);
      } else {
        await createRow(
          scope,
          ctx,
          "task_steps",
          { id: crypto.randomUUID(), task_id: id, position, text: s.text },
          `Step of ${before.title}`,
        );
      }
    }
    for (const s of before.steps) if (!seen.has(s.id)) await deleteRow(scope, ctx, "task_steps", s.id, `Step of ${before.title}`);
  }
  return getTask(scope, id, viewer);
}

/** Deletes a task nobody was given; archives one that was, so what was done stays readable. Answers which. */
export async function removeTask(
  scope: CompanyScope,
  ctx: ChangeContext,
  viewer: string,
  id: string,
  now = Date.now(),
): Promise<{ archived: boolean }> {
  const task = await getTask(scope, id, viewer);
  const given = await scope.selectFrom("task_assignments").select("id").where("task_id", "=", id).limit(1).execute();
  if (given.length > 0) {
    await updateRow(scope, ctx, "tasks", id, { archived_at: now }, `Task ${task.title}`);
    return { archived: true };
  }
  // The pictures and videos go with it (their bytes are not in the history); the steps come back with an undo.
  await scope.deleteFrom("task_media").where("task_id", "=", id).execute();
  for (const s of task.steps) await deleteRow(scope, ctx, "task_steps", s.id, `Step of ${task.title}`);
  await deleteRow(scope, ctx, "tasks", id, `Task ${task.title}`);
  return { archived: false };
}

/** The task made from a recipe (the whole of it, or the given steps of it), when there is one that is not archived. */
export async function taskOfRecipe(
  scope: CompanyScope,
  recipeId: string,
  viewer: string,
  part: { from: number; to: number } | null = null,
): Promise<TaskView | null> {
  let q = scope.selectFrom("tasks").selectAll().where("recipe_id", "=", recipeId).where("archived_at", "is", null);
  q = part ? q.where("recipe_from_step", "=", part.from).where("recipe_to_step", "=", part.to) : q.where("recipe_from_step", "is", null);
  const row = await q.orderBy("created_at").executeTakeFirst();
  if (!row || !seesLevel(viewer, row.level)) return null;
  return (await viewsOf(scope, [row]))[0]!;
}

/**
 * The minutes a task made from a recipe takes: its hands-on minutes plus 10 %, rounded up. Waiting (resting) time is
 * not work, so it is not counted. Null when no step says how long it takes by hand.
 */
export function minutesFromHandsOn(handsOn: number): number | null {
  if (!(handsOn > 0)) return null;
  return Math.min(1440, Math.ceil(handsOn * 1.1 - 1e-9));
}
