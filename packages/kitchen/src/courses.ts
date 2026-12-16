import { updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Courses and minutes to plate (ADR 0029, amendment "orders, courses and the timer"). A dish is served in a course (starter, main
 * course, ...), and takes some minutes from the moment the kitchen accepts the order to the plate. A station's display uses both to
 * show what the other stations still need for the same course of an order. The list of courses is the business's own
 * (`company_settings`, key `menu.courses`); a dish names a course by its id, so a course can be renamed without touching dishes.
 */
export interface Course {
  id: string;
  name: string;
}

const KEY = "menu.courses";
/** What a business starts with, in the order they are served. */
export const DEFAULT_COURSES: Course[] = [
  { id: "aperitif", name: "Aperitif" },
  { id: "starter", name: "Starter" },
  { id: "entree", name: "Entrée" },
  { id: "main", name: "Main course" },
  { id: "second", name: "Second course" },
  { id: "dessert", name: "Dessert" },
];
export const PLATE_MINUTES_MAX = 240;

function clean(raw: unknown): Course[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Course[] = [];
  for (const c of raw) {
    const o = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
    const name = typeof o.name === "string" ? o.name.trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 40) throw new InputError("Give every course a name of 1 to 40 characters.", "courses");
    const id = typeof o.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.id) ? o.id : crypto.randomUUID();
    if (out.some((x) => x.id === id || x.name.toLowerCase() === name.toLowerCase()))
      throw new InputError(`"${name}" is in the list twice.`, "courses", { key: '"{{name}}" is in the list twice.', values: { name } });
    out.push({ id, name });
  }
  if (out.length > 12) throw new InputError("A list of at most 12 courses.", "courses");
  return out;
}

/** The business's courses in serving order; the ready-made list until it saves its own. */
export async function getCourses(scope: CompanyScope): Promise<Course[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  if (!row) return DEFAULT_COURSES;
  try {
    return clean(JSON.parse(row.value)) ?? DEFAULT_COURSES;
  } catch {
    return DEFAULT_COURSES;
  }
}

/** Saves the list of courses. A course that is left out is taken off its dishes: they then have no course. */
export async function setCourses(scope: CompanyScope, ctx: ChangeContext, raw: unknown): Promise<Course[]> {
  const list = clean(raw);
  if (!list) throw new InputError("Send the list of courses.", "courses");
  const now = ctx.now ?? Date.now();
  const kept = new Set(list.map((c) => c.id));
  for (const d of await scope.selectFrom("menu_items").select(["id", "name", "course"]).where("course", "is not", null).execute())
    if (!kept.has(d.course!)) await updateRow(scope, ctx, "menu_items", d.id, { course: null }, `Course of ${d.name}`);
  await scope
    .insertInto("company_settings", { key: KEY, value: JSON.stringify(list), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: JSON.stringify(list), updated_at: now }))
    .execute();
  return list;
}

async function courseId(scope: CompanyScope, raw: unknown): Promise<string | null> {
  if (raw == null || raw === "") return null;
  const found = typeof raw === "string" ? (await getCourses(scope)).find((c) => c.id === raw) : undefined;
  if (!found) throw new InputError("That course is not in the list any more.", "course");
  return found.id;
}
function minutes(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > PLATE_MINUTES_MAX)
    throw new InputError(`Minutes to plate is a whole number from 1 to ${PLATE_MINUTES_MAX}.`, "plateMinutes", {
      key: "Minutes to plate is a whole number from 1 to {{PLATE_MINUTES_MAX}}.",
      values: { PLATE_MINUTES_MAX },
    });
  return raw;
}

/** Says the course of one dish, its minutes to plate, or both. What is left out stays as it is; null takes it away. */
export async function setDishService(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { menuItemId: unknown; course?: unknown; plateMinutes?: unknown },
): Promise<void> {
  const dish =
    typeof input.menuItemId === "string"
      ? await scope
          .selectFrom("menu_items")
          .select(["id", "name", "course", "plate_minutes"])
          .where("id", "=", input.menuItemId)
          .executeTakeFirst()
      : undefined;
  if (!dish) throw new InputError("That dish is no longer on the menu.", "menuItemId");
  const patch: { course?: string | null; plate_minutes?: number | null } = {};
  if (input.course !== undefined) {
    const course = await courseId(scope, input.course);
    if (course !== dish.course) patch.course = course;
  }
  if (input.plateMinutes !== undefined) {
    const m = minutes(input.plateMinutes);
    if (m !== dish.plate_minutes) patch.plate_minutes = m;
  }
  if (Object.keys(patch).length) await updateRow(scope, ctx, "menu_items", dish.id, patch, `Service of ${dish.name}`);
}

/** The shortcut: every dish of one category gets the same course (null takes it away). Returns how many dishes changed. */
export async function setCategoryCourse(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { category: unknown; course: unknown },
): Promise<number> {
  if (input.category != null && typeof input.category !== "string") throw new InputError("Choose a category.", "category");
  const category = (input.category ?? "").trim();
  const course = await courseId(scope, input.course);
  const dishes = (
    await scope.selectFrom("menu_items").select(["id", "category", "course"]).where("archived_at", "is", null).execute()
  ).filter((d) => (d.category ?? "") === category);
  if (!dishes.length) throw new InputError("No dish has that category.", "category");
  let changed = 0;
  for (const d of dishes) {
    if (d.course === course) continue;
    await updateRow(scope, ctx, "menu_items", d.id, { course }, `Course of ${category || "dishes without a category"}`);
    changed += 1;
  }
  return changed;
}
