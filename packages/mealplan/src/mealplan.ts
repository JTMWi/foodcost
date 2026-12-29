import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { addDays, isDay, mondayOf, weekOf } from "./days.ts";

/*
 * The meal plan (John, 29 Dec, phase 1): what is cooked for which meal on which day at a site. A meal is a slot of the business (Lunch and Dinner to
 * start, own names allowed); what is planned in it is a recipe or a plain note with a number of servings. The plan itself moves no stock, makes no order
 * and books nothing. Every change goes through the change history, so Undo takes a move, a copy or a delete back in one step.
 */
export const DEFAULT_SLOTS = ["Lunch", "Dinner"] as const;
export const SLOTS_MAX = 8;
export const SERVINGS_MAX = 100_000;
export const NOTE_MAX = 200;
/** One cell (a meal on a day) holds at most this many dishes, and a week at most this many entries, so a copy can never run away. */
export const CELL_MAX = 20;

export interface MealSlot {
  id: string;
  name: string;
}
export interface MealEntry {
  id: string;
  siteId: string;
  day: string;
  slotId: string;
  /** Null for a plain note, and for a recipe that is gone (then `recipeName` is null too and the note, if any, is what is left). */
  recipeId: string | null;
  recipeName: string | null;
  note: string | null;
  servings: number;
  /** The planned batch this dish was turned into, or null (phase 2). */
  planId: string | null;
}
export interface EntryInput {
  siteId?: unknown;
  day?: unknown;
  slotId?: unknown;
  recipeId?: unknown;
  note?: unknown;
  servings?: unknown;
}

const cleanSlotName = (raw: unknown): string => {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 30) throw new InputError("Give the meal a name of 1 to 30 characters.", "name");
  return name;
};
const cleanNote = (raw: unknown): string | null => {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new InputError("Write the note as text.", "note");
  const note = raw.trim().replace(/\s+/g, " ");
  if (note.length > NOTE_MAX) throw new InputError(`A note is at most ${NOTE_MAX} characters.`, "note");
  return note || null;
};
const cleanServings = (raw: unknown): number => {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > SERVINGS_MAX)
    throw new InputError(`Servings must be more than 0 and at most ${SERVINGS_MAX}.`, "servings");
  return Math.round(n * 100) / 100;
};
const cleanDay = (raw: unknown, field = "day"): string => {
  if (!isDay(raw)) throw new InputError("Choose a day.", field);
  return raw;
};

/** The business's meals in their order. Nothing is written: see `ensureSlots`. */
export async function listSlots(scope: CompanyScope): Promise<MealSlot[]> {
  return scope.selectFrom("meal_slots").select(["id", "name"]).orderBy("position").orderBy("name_key").execute();
}

/**
 * The meals, made first (Lunch and Dinner) when the business has none yet. A business that took every meal away gets these two again. They are written
 * with plain statements, not in the change history: it is a starting point, not an edit anyone would undo, and a reader may be the one who opens it first.
 */
export async function ensureSlots(scope: CompanyScope): Promise<MealSlot[]> {
  const have = await listSlots(scope);
  if (have.length) return have;
  let position = 0;
  for (const name of DEFAULT_SLOTS) {
    position += 1;
    await scope
      .insertInto("meal_slots", { id: crypto.randomUUID(), name, name_key: name.toLowerCase(), position })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  return listSlots(scope);
}

async function slotNameFree(scope: CompanyScope, name: string, except?: string): Promise<void> {
  const same = await scope.selectFrom("meal_slots").select("id").where("name_key", "=", name.toLowerCase()).executeTakeFirst();
  if (same && same.id !== except) throw new InputError("You already have a meal with that name.", "name");
}

export async function addSlot(scope: CompanyScope, ctx: ChangeContext, input: { name?: unknown }): Promise<string> {
  const name = cleanSlotName(input.name);
  await slotNameFree(scope, name);
  const all = await scope.selectFrom("meal_slots").select("position").execute();
  if (all.length >= SLOTS_MAX) throw new InputError(`A business has at most ${SLOTS_MAX} meals.`, "name");
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "meal_slots",
    { id, name, name_key: name.toLowerCase(), position: all.reduce((m, r) => Math.max(m, r.position), 0) + 1 },
    `Meal ${name}`,
  );
  return id;
}

export async function renameSlot(scope: CompanyScope, ctx: ChangeContext, id: string, input: { name?: unknown }): Promise<boolean> {
  const row = await scope.selectFrom("meal_slots").select("id").where("id", "=", id).executeTakeFirst();
  if (!row) return false;
  const name = cleanSlotName(input.name);
  await slotNameFree(scope, name, id);
  await updateRow(scope, ctx, "meal_slots", id, { name, name_key: name.toLowerCase() }, `Meal ${name}`);
  return true;
}

/** Takes a meal away. Refused while something is planned in it: moving or removing those dishes is the person's call, never a side effect. */
export async function removeSlot(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope.selectFrom("meal_slots").select(["id", "name"]).where("id", "=", id).executeTakeFirst();
  if (!row) return false;
  const used = await scope.selectFrom("meal_plan_entries").select("id").where("slot_id", "=", id).limit(1).executeTakeFirst();
  if (used) throw new InputError(`Something is planned for ${row.name}. Move or remove those dishes first.`, "name");
  await deleteRow(scope, ctx, "meal_slots", id, `Meal ${row.name}`);
  return true;
}

async function siteHere(scope: CompanyScope, siteId: unknown): Promise<string> {
  if (typeof siteId !== "string" || !siteId) throw new InputError("Choose a site.", "siteId");
  const site = await scope.selectFrom("sites").select("id").where("id", "=", siteId).where("archived_at", "is", null).executeTakeFirst();
  if (!site) throw new InputError("That site isn't here.", "siteId");
  return site.id;
}

/** Every entry of the days `from` to `from + days - 1` at a site, in the order of the meals and then of the cell. */
export async function entriesBetween(scope: CompanyScope, siteId: string, from: string, days: number): Promise<MealEntry[]> {
  const last = addDays(from, days - 1);
  const rows = await scope
    .selectFrom("meal_plan_entries")
    .leftJoin("recipes", "recipes.id", "meal_plan_entries.recipe_id")
    .innerJoin("meal_slots", "meal_slots.id", "meal_plan_entries.slot_id")
    .select([
      "meal_plan_entries.id as id",
      "meal_plan_entries.site_id as site_id",
      "meal_plan_entries.day as day",
      "meal_plan_entries.slot_id as slot_id",
      "meal_plan_entries.recipe_id as recipe_id",
      "recipes.name as recipe_name",
      "meal_plan_entries.note as note",
      "meal_plan_entries.servings as servings",
      "meal_plan_entries.plan_id as plan_id",
    ])
    .where("meal_plan_entries.site_id", "=", siteId)
    .where("meal_plan_entries.day", ">=", from)
    .where("meal_plan_entries.day", "<=", last)
    .orderBy("meal_plan_entries.day")
    .orderBy("meal_slots.position")
    .orderBy("meal_plan_entries.position")
    .orderBy("meal_plan_entries.created_at")
    .orderBy("meal_plan_entries.id")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    siteId: r.site_id,
    day: r.day,
    slotId: r.slot_id,
    recipeId: r.recipe_id,
    recipeName: r.recipe_name ?? null,
    note: r.note,
    servings: r.servings,
    planId: r.plan_id,
  }));
}

/** The week that holds `day`, Monday first: its days and everything planned in it. */
export async function getWeek(scope: CompanyScope, siteId: unknown, day: unknown) {
  const site = await siteHere(scope, siteId);
  const monday = mondayOf(cleanDay(day, "from"));
  return { siteId: site, from: monday, days: weekOf(monday), entries: await entriesBetween(scope, site, monday, 7) };
}

async function cellSize(scope: CompanyScope, siteId: string, day: string, slotId: string): Promise<number> {
  const rows = await scope
    .selectFrom("meal_plan_entries")
    .select("position")
    .where("site_id", "=", siteId)
    .where("day", "=", day)
    .where("slot_id", "=", slotId)
    .execute();
  return rows.length;
}
async function nextPosition(scope: CompanyScope, siteId: string, day: string, slotId: string): Promise<number> {
  const rows = await scope
    .selectFrom("meal_plan_entries")
    .select("position")
    .where("site_id", "=", siteId)
    .where("day", "=", day)
    .where("slot_id", "=", slotId)
    .execute();
  return rows.reduce((m, r) => Math.max(m, r.position), 0) + 1;
}
async function slotHere(scope: CompanyScope, slotId: unknown): Promise<{ id: string; name: string }> {
  const slot =
    typeof slotId === "string" && slotId
      ? await scope.selectFrom("meal_slots").select(["id", "name"]).where("id", "=", slotId).executeTakeFirst()
      : undefined;
  if (!slot) throw new InputError("Choose a meal.", "slotId");
  return slot;
}

const labelOf = (day: string, slot: string, what: string) => `Meal plan ${day} ${slot}: ${what}`;

/** Plans a recipe (with its servings) or a plain note in a meal of a day. */
export async function addEntry(scope: CompanyScope, ctx: ChangeContext, input: EntryInput): Promise<string> {
  const siteId = await siteHere(scope, input.siteId);
  const day = cleanDay(input.day);
  const slot = await slotHere(scope, input.slotId);
  const note = cleanNote(input.note);
  let recipe: { id: string; name: string; servings: number } | null = null;
  if (input.recipeId != null && input.recipeId !== "") {
    if (typeof input.recipeId !== "string") throw new InputError("Choose a recipe from the list.", "recipeId");
    recipe =
      (await scope
        .selectFrom("recipes")
        .select(["id", "name", "servings"])
        .where("id", "=", input.recipeId)
        .where("archived_at", "is", null)
        .executeTakeFirst()) ?? null;
    if (!recipe) throw new InputError("That recipe isn't here any more.", "recipeId");
  }
  if (!recipe && !note) throw new InputError("Choose a recipe or write a note.", "recipeId");
  // A recipe with no servings given is planned for what the recipe makes; a note alone for one.
  const servings = input.servings == null || input.servings === "" ? (recipe?.servings ?? 1) : cleanServings(input.servings);
  if ((await cellSize(scope, siteId, day, slot.id)) >= CELL_MAX)
    throw new InputError(`${slot.name} on ${day} already has ${CELL_MAX} dishes. That is the most one meal holds.`, "slotId");
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "meal_plan_entries",
    {
      id,
      site_id: siteId,
      day,
      slot_id: slot.id,
      recipe_id: recipe?.id ?? null,
      note,
      servings,
      position: await nextPosition(scope, siteId, day, slot.id),
      created_at: Date.now(),
      plan_id: null,
    },
    labelOf(day, slot.name, recipe?.name ?? note ?? ""),
  );
  return id;
}

/** Changes what is planned: its servings or note, or moves it to another day or meal (a move goes to the end of the new cell). Only what changed is written. */
export async function changeEntry(scope: CompanyScope, ctx: ChangeContext, id: string, input: EntryInput): Promise<boolean> {
  const row = await scope
    .selectFrom("meal_plan_entries")
    .select(["id", "site_id", "day", "slot_id", "recipe_id", "note", "servings"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) return false;
  const patch: { day?: string; slot_id?: string; servings?: number; note?: string | null; position?: number } = {};
  const day = input.day === undefined ? row.day : cleanDay(input.day);
  const slot = input.slotId === undefined ? await slotHere(scope, row.slot_id) : await slotHere(scope, input.slotId);
  if (input.servings !== undefined) {
    const servings = cleanServings(input.servings);
    if (servings !== row.servings) patch.servings = servings;
  }
  if (input.note !== undefined) {
    const note = cleanNote(input.note);
    if (!note && !row.recipe_id) throw new InputError("A dish with no recipe needs its note.", "note");
    if (note !== row.note) patch.note = note;
  }
  if (day !== row.day || slot.id !== row.slot_id) {
    if ((await cellSize(scope, row.site_id, day, slot.id)) >= CELL_MAX)
      throw new InputError(`${slot.name} on ${day} already has ${CELL_MAX} dishes. That is the most one meal holds.`, "slotId");
    patch.day = day;
    patch.slot_id = slot.id;
    patch.position = await nextPosition(scope, row.site_id, day, slot.id);
  }
  if (!Object.keys(patch).length) return true;
  await updateRow(scope, ctx, "meal_plan_entries", id, patch, labelOf(day, slot.name, row.note ?? "a dish"));
  return true;
}

export async function removeEntry(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope.selectFrom("meal_plan_entries").select(["id", "day", "note", "slot_id"]).where("id", "=", id).executeTakeFirst();
  if (!row) return false;
  const slot = await scope.selectFrom("meal_slots").select("name").where("id", "=", row.slot_id).executeTakeFirst();
  await deleteRow(scope, ctx, "meal_plan_entries", id, labelOf(row.day, slot?.name ?? "", row.note ?? "a dish"));
  return true;
}

/**
 * Copies what is planned for the days in `fromDays` onto the days in `toDays` (same order: the first onto the first). A dish that is already there
 * as it is (same meal, recipe, note and servings) is not added again, so a second press adds nothing. Returns how many dishes were added.
 */
async function copyDays(scope: CompanyScope, ctx: ChangeContext, siteId: string, fromDays: string[], toDays: string[]): Promise<number> {
  const slots = new Map((await listSlots(scope)).map((s) => [s.id, s.name]));
  const sources = await entriesBetween(scope, siteId, fromDays[0]!, fromDays.length);
  const targets = await entriesBetween(scope, siteId, toDays[0]!, toDays.length);
  const key = (e: { day: string; slotId: string; recipeId: string | null; note: string | null; servings: number }) =>
    JSON.stringify([e.day, e.slotId, e.recipeId, e.note, e.servings]);
  const there = new Map<string, number>();
  const size = new Map<string, number>();
  for (const e of targets) {
    there.set(key(e), (there.get(key(e)) ?? 0) + 1);
    size.set(`${e.day}|${e.slotId}`, (size.get(`${e.day}|${e.slotId}`) ?? 0) + 1);
  }
  let added = 0;
  const wanted = new Map<string, number>();
  for (const e of sources) {
    const day = toDays[fromDays.indexOf(e.day)]!;
    const copy = { ...e, day };
    const k = key(copy);
    // Two equal dishes in the source count twice: copy as many as are missing.
    wanted.set(k, (wanted.get(k) ?? 0) + 1);
    if ((there.get(k) ?? 0) >= wanted.get(k)!) continue;
    const cell = `${day}|${e.slotId}`;
    if ((size.get(cell) ?? 0) >= CELL_MAX)
      throw new InputError(`${slots.get(e.slotId) ?? "A meal"} on ${day} would hold more than ${CELL_MAX} dishes.`, "to");
    size.set(cell, (size.get(cell) ?? 0) + 1);
    await createRow(
      scope,
      ctx,
      "meal_plan_entries",
      {
        id: crypto.randomUUID(),
        site_id: siteId,
        day,
        slot_id: e.slotId,
        recipe_id: e.recipeId,
        note: e.note,
        servings: e.servings,
        position: await nextPosition(scope, siteId, day, e.slotId),
        created_at: Date.now(),
        plan_id: null,
      },
      labelOf(day, slots.get(e.slotId) ?? "", e.recipeName ?? e.note ?? "a dish"),
    );
    added += 1;
  }
  return added;
}

export async function copyDay(scope: CompanyScope, ctx: ChangeContext, input: { siteId?: unknown; from?: unknown; to?: unknown }) {
  const siteId = await siteHere(scope, input.siteId);
  const from = cleanDay(input.from, "from");
  const to = cleanDay(input.to, "to");
  if (from === to) throw new InputError("Choose another day to copy to.", "to");
  return { added: await copyDays(scope, ctx, siteId, [from], [to]) };
}

/** Copies a whole week onto another (any day of each is enough; weeks start on Monday). */
export async function copyWeek(scope: CompanyScope, ctx: ChangeContext, input: { siteId?: unknown; from?: unknown; to?: unknown }) {
  const siteId = await siteHere(scope, input.siteId);
  const from = mondayOf(cleanDay(input.from, "from"));
  const to = mondayOf(cleanDay(input.to, "to"));
  if (from === to) throw new InputError("Choose another week to copy to.", "to");
  return { added: await copyDays(scope, ctx, siteId, weekOf(from), weekOf(to)) };
}

/**
 * What a week asks to be made (phase 2): the recipes of its dishes that were not turned into a planned batch yet, added up per recipe and day.
 * A day that is already past is left out. Nothing is written.
 */
export interface WeekBatch {
  day: string;
  recipeId: string;
  recipeName: string;
  servings: number;
  entryIds: string[];
}
export async function batchesToMake(
  scope: CompanyScope,
  siteId: unknown,
  from: unknown,
  today: string,
): Promise<{ siteId: string; from: string; batches: WeekBatch[]; made: number }> {
  const week = await getWeek(scope, siteId, from);
  const batches = new Map<string, WeekBatch>();
  let made = 0;
  for (const e of week.entries) {
    if (!e.recipeId || !e.recipeName || e.day < today) continue;
    if (e.planId) {
      made += 1;
      continue;
    }
    const key = `${e.day}|${e.recipeId}`;
    const b = batches.get(key) ?? { day: e.day, recipeId: e.recipeId, recipeName: e.recipeName, servings: 0, entryIds: [] };
    b.servings += e.servings;
    b.entryIds.push(e.id);
    batches.set(key, b);
  }
  return { siteId: week.siteId, from: week.from, batches: [...batches.values()], made };
}

/** Remember which planned batch these dishes were turned into. A plain write on purpose: not part of the history, so Undo of the plan leaves the mark. */
export async function markMade(scope: CompanyScope, entryIds: string[], planId: string): Promise<void> {
  if (!entryIds.length) return;
  await scope.updateTable("meal_plan_entries").set({ plan_id: planId }).where("id", "in", entryIds).execute();
}
