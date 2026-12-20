import { createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import {
  ingredientLineCost,
  isUnit,
  recipeTotals,
  subRecipeCost,
  wouldLoop,
  type CostProblem,
  type Nutrition,
  type RecipeTotals,
  convertQty,
} from "@foodcost/costing";
import { cleanName, InputError } from "./errors.ts";
import { loadPriceBook, SERVING } from "./pricebook.ts";
import { getAllergenDisplay } from "./options.ts";
import { lineAllergens, lineGaps, recipeLabels, type LabelView, type LineAllergens, type LineGaps } from "./labels.ts";
import { checkImages, MAX_PHOTOS } from "./images.ts";
import { deleteIngredient } from "./catalog.ts";
import { prepStockUnits, renamePrep } from "./prep.ts";

export type LineInput =
  | { ingredientId: string; qty: number; unit: string; yieldPercent?: number | null; note?: string | null }
  | { groupId: string; qty: number; unit: string; yieldPercent?: number | null; note?: string | null }
  /** Servings of another recipe, or with a `unit` (g, ml, ...) that amount of what it makes (it must say how much it makes). */
  | { subRecipeId: string; qty: number; unit?: string | null; note?: string | null };

export interface RecipeInput {
  name: string;
  servings: number;
  /** How much the whole recipe makes ("2.5 l"), so other recipes can use part of it by amount. Null or left out: not said. */
  yield?: { qty: number; unit: string } | null;
  steps?: { text: string; imageId?: string; handsOnMin?: number | null; restMin?: number | null }[];
  /** Image ids, the main photo first. Left out on an update: the photos stay as they are. */
  photos?: string[];
  lines: LineInput[];
  /** Where an imported recipe came from; only used when creating. */
  source?: { type: "url" | "mealie"; ref: string; url: string; at: number } | null;
  /** Nutrition per serving as the source states it; only used when creating. */
  referenceNutrition?: Nutrition | null;
}

function cleanServings(n: unknown): number {
  const v = Number(n);
  if (!(v > 0 && v <= 10_000)) throw new InputError("Enter how many servings the recipe makes, more than 0.", "servings");
  return v;
}

function cleanYield(y: RecipeInput["yield"]): { yield_qty: number | null; yield_unit: string | null } {
  if (y == null || (y.qty == null && !y.unit)) return { yield_qty: null, yield_unit: null };
  const qty = Number(y.qty);
  if (!(qty > 0 && qty < 1_000_000)) throw new InputError("Enter how much the recipe makes, more than 0.", "yield.qty");
  if (!isUnit(y.unit)) throw new InputError("Choose a unit from the list.", "yield.unit");
  return { yield_qty: qty, yield_unit: y.unit };
}

/** Minutes of a step: a whole number from 1 to 2880 (two days), or nothing. */
function stepMinutes(raw: unknown, key: "handsOnMin" | "restMin"): Record<string, number> {
  if (raw == null || raw === "" || raw === 0) return {};
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 2880)
    throw new InputError("Minutes of a step is a whole number from 1 to 2880.", "steps");
  return { [key]: raw };
}

async function cleanSteps(scope: CompanyScope, steps: RecipeInput["steps"]): Promise<string | null> {
  if (!steps?.length) return null;
  if (steps.length > 200) throw new InputError("Keep it to 200 steps or fewer.", "steps");
  await checkImages(
    scope,
    steps.flatMap((s) => (s.imageId ? [String(s.imageId)] : [])),
    "steps",
  );
  return JSON.stringify(
    steps.map((s) => ({
      text: String(s.text ?? "").slice(0, 4000),
      ...(s.imageId ? { imageId: String(s.imageId) } : {}),
      ...stepMinutes(s.handsOnMin, "handsOnMin"),
      ...stepMinutes(s.restMin, "restMin"),
    })),
  );
}

async function cleanPhotos(scope: CompanyScope, photos: RecipeInput["photos"]): Promise<string | null | undefined> {
  if (photos === undefined) return undefined;
  if (!Array.isArray(photos)) throw new InputError("Photos must be a list.", "photos");
  if (photos.length > MAX_PHOTOS)
    throw new InputError(`A recipe can have up to ${MAX_PHOTOS} photos.`, "photos", {
      key: "A recipe can have up to {{MAX_PHOTOS}} photos.",
      values: { MAX_PHOTOS },
    });
  const ids = await checkImages(scope, photos, "photos");
  return ids.length ? JSON.stringify(ids) : null;
}

async function cleanLines(scope: CompanyScope, recipeId: string, lines: LineInput[]) {
  if (lines.length > 300) throw new InputError("Keep it to 300 lines or fewer.", "lines");
  const book = await loadPriceBook(scope);
  const out = [];
  for (const [i, l] of lines.entries()) {
    const field = `lines.${i}`;
    if (!(Number(l.qty) > 0 && Number(l.qty) < 1_000_000)) throw new InputError("Enter a quantity more than 0.", `${field}.qty`);
    const base = { position: i, qty: Number(l.qty), note: l.note ? String(l.note).slice(0, 500) : null };
    if ("subRecipeId" in l) {
      if (!book.recipe(l.subRecipeId)) throw new InputError("That recipe no longer exists.", field);
      if (wouldLoop(book, recipeId, l.subRecipeId))
        throw new InputError("A recipe can't contain itself, directly or through another recipe.", field);
      let unit = SERVING;
      if (l.unit != null && l.unit !== SERVING) {
        // By amount: only of a recipe that says how much it makes, in a unit of the same kind.
        if (!isUnit(l.unit)) throw new InputError("Choose a unit from the list.", `${field}.unit`);
        const made = book.recipe(l.subRecipeId)!.yield;
        if (!made)
          throw new InputError(
            `${book.name(l.subRecipeId)} doesn't say how much it makes. Add that to it first, or use it by servings.`,
            `${field}.unit`,
            {
              key: "{{v1}} doesn't say how much it makes. Add that to it first, or use it by servings.",
              values: { v1: book.name(l.subRecipeId) },
            },
          );
        if (convertQty(1, l.unit, made.unit) == null)
          throw new InputError(`${book.name(l.subRecipeId)} makes ${made.qty} ${made.unit}: choose a unit of that kind.`, `${field}.unit`, {
            key: "{{v1}} makes {{qty}} {{unit}}: choose a unit of that kind.",
            values: { v1: book.name(l.subRecipeId), qty: made.qty, unit: made.unit },
          });
        unit = l.unit;
      }
      out.push({ ...base, ingredient_id: null, group_id: null, sub_recipe_id: l.subRecipeId, unit, yield_percent: null });
      continue;
    }
    if (!isUnit(l.unit)) throw new InputError("Choose a unit from the list.", `${field}.unit`);
    const y = l.yieldPercent == null ? null : Number(l.yieldPercent);
    if (y != null && !(y > 0 && y <= 100)) throw new InputError("Yield is a percentage from 1 to 100.", `${field}.yieldPercent`);
    if ("ingredientId" in l) {
      const ok = await scope.selectFrom("ingredients").select(["id", "name", "kind"]).where("id", "=", l.ingredientId).executeTakeFirst();
      if (!ok) throw new InputError("That ingredient no longer exists.", field);
      if (ok.kind === "supply")
        throw new InputError(`${ok.name} is a supply, not food, so it can't go into a recipe.`, field, {
          key: "{{name}} is a supply, not food, so it can't go into a recipe.",
          values: { name: ok.name },
        });
      if (ok.kind === "prep")
        throw new InputError(`${ok.name} is made here: add its recipe to this one instead.`, field, {
          key: "{{name}} is made here: add its recipe to this one instead.",
          values: { name: ok.name },
        });
      out.push({ ...base, ingredient_id: l.ingredientId, group_id: null, sub_recipe_id: null, unit: l.unit, yield_percent: y });
    } else {
      const ok = await scope.selectFrom("ingredient_groups").select("id").where("id", "=", l.groupId).executeTakeFirst();
      if (!ok) throw new InputError("That group no longer exists.", field);
      out.push({ ...base, ingredient_id: null, group_id: l.groupId, sub_recipe_id: null, unit: l.unit, yield_percent: y });
    }
  }
  return out;
}

/** Creates or replaces a recipe and its lines in one recorded save (undo restores both). */
export async function saveRecipe(scope: CompanyScope, ctx: ChangeContext, input: RecipeInput, id?: string): Promise<string> {
  const name = cleanName(input.name);
  const servings = cleanServings(input.servings);
  const made = cleanYield(input.yield);
  const steps = await cleanSteps(scope, input.steps);
  const photos = await cleanPhotos(scope, input.photos);
  const now = ctx.now ?? Date.now();
  const label = `Recipe ${name}`;
  const recipeId = id ?? crypto.randomUUID();

  if (!id) {
    await createRow(
      scope,
      ctx,
      "recipes",
      {
        id: recipeId,
        name,
        servings,
        ...made,
        steps,
        photos: photos ?? null,
        archived_at: null,
        created_at: now,
        updated_at: now,
        source: input.source
          ? JSON.stringify({
              type: input.source.type,
              ref: String(input.source.ref).slice(0, 500),
              url: String(input.source.url ?? "").slice(0, 500),
              at: input.source.at,
            })
          : null,
        reference_nutrition: input.referenceNutrition ? JSON.stringify(input.referenceNutrition) : null,
        prep_ingredient_id: null,
      },
      label,
    );
  } else {
    const exists = await scope.selectFrom("recipes").select(["id", "name", "prep_ingredient_id"]).where("id", "=", id).executeTakeFirst();
    if (!exists) throw new InputError("That recipe no longer exists.");
    if (exists.prep_ingredient_id) {
      // Kept in stock ready-made: its stock is counted in a unit of what it makes, so that has to stay that kind of unit.
      if (input.yield !== undefined) {
        const unit = (await prepStockUnits(scope, exists.prep_ingredient_id)).find(
          (u) => !made.yield_unit || convertQty(1, u, made.yield_unit) == null,
        );
        if (unit)
          throw new InputError(
            `This recipe is kept in stock in ${unit}. Keep how much it makes in that kind of unit, or stop keeping track of it first.`,
            "yield.unit",
            {
              key: "This recipe is kept in stock in {{unit}}. Keep how much it makes in that kind of unit, or stop keeping track of it first.",
              values: { unit },
            },
          );
      }
      if (exists.name !== name) await renamePrep(scope, ctx, exists.prep_ingredient_id, name, label);
    }
    // Recipes that take part of this one by amount need it to keep saying how much it makes, in that kind of unit.
    if (input.yield !== undefined) {
      const byAmount = await scope
        .selectFrom("recipe_lines")
        .select(["recipe_id", "unit"])
        .where("sub_recipe_id", "=", id)
        .where("unit", "<>", SERVING)
        .execute();
      const stuck = byAmount.find((l) => !made.yield_unit || convertQty(1, l.unit, made.yield_unit) == null);
      if (stuck) {
        const user = await scope.selectFrom("recipes").select("name").where("id", "=", stuck.recipe_id).executeTakeFirst();
        throw new InputError(
          `${user?.name ?? "Another recipe"} uses this recipe by quantity (${stuck.unit}). Keep how much it makes in that kind of unit, or change it there first.`,
          "yield.unit",
          {
            key: "{{v1}} uses this recipe by quantity ({{unit}}). Keep how much it makes in that kind of unit, or change it there first.",
            values: { v1: user?.name ?? "Another recipe", unit: stuck.unit },
          },
        );
      }
    }
  }
  const lines = await cleanLines(scope, recipeId, input.lines);
  if (!id) {
    for (const l of lines) await createRow(scope, ctx, "recipe_lines", { id: crypto.randomUUID(), recipe_id: recipeId, ...l }, label);
    return recipeId;
  }
  await updateRow(
    scope,
    ctx,
    "recipes",
    id,
    { name, servings, ...(input.yield === undefined ? {} : made), steps, ...(photos === undefined ? {} : { photos }), updated_at: now },
    label,
  );
  // Only what changed is written (and recorded): a line that stays keeps its row, so saving a long recipe
  // after changing one amount records one change, not every line twice.
  const old = await scope.selectFrom("recipe_lines").select(LINE_COLUMNS).where("recipe_id", "=", id).orderBy("position").execute();
  const { keep, add, remove } = matchLines(old, lines);
  for (const l of remove) await deleteRow(scope, ctx, "recipe_lines", l.id, label);
  for (const { was, now: next } of keep)
    if (LINE_COLUMNS.some((c) => c !== "id" && was[c] !== next[c])) await updateRow(scope, ctx, "recipe_lines", was.id, next, label);
  for (const l of add) await createRow(scope, ctx, "recipe_lines", { id: crypto.randomUUID(), recipe_id: recipeId, ...l }, label);
  return recipeId;
}

const LINE_COLUMNS = ["id", "position", "ingredient_id", "group_id", "sub_recipe_id", "qty", "unit", "yield_percent", "note"] as const;
type LineValues = {
  position: number;
  ingredient_id: string | null;
  group_id: string | null;
  sub_recipe_id: string | null;
  qty: number;
  unit: string;
  yield_percent: number | null;
  note: string | null;
};
/** What a line is a line of: the same thing in the old and the new recipe is the same line. */
const lineOf = (l: LineValues) => `${l.ingredient_id ?? ""}|${l.group_id ?? ""}|${l.sub_recipe_id ?? ""}`;

/**
 * Pairs the lines a recipe had with the lines it is saved with. A line of the same thing is kept (and
 * changed where it differs): first the one at the same place, then, in order, any other of that thing.
 * Old lines without a pair are removed, new ones without a pair are added.
 */
export function matchLines<Old extends LineValues & { id: string }, New extends LineValues>(
  old: Old[],
  next: New[],
): { keep: { was: Old; now: New }[]; add: New[]; remove: Old[] } {
  const free = new Map<string, Old[]>();
  for (const o of old) free.set(lineOf(o), [...(free.get(lineOf(o)) ?? []), o]);
  const pairs = new Map<New, Old>();
  const take = (n: New, pick: (candidates: Old[]) => number) => {
    const candidates = free.get(lineOf(n));
    if (!candidates?.length || pairs.has(n)) return;
    const i = pick(candidates);
    if (i >= 0) pairs.set(n, candidates.splice(i, 1)[0]!);
  };
  for (const n of next) take(n, (c) => c.findIndex((o) => o.position === n.position));
  for (const n of next) take(n, () => 0);
  return {
    keep: next.filter((n) => pairs.has(n)).map((n) => ({ was: pairs.get(n)!, now: n })),
    add: next.filter((n) => !pairs.has(n)),
    remove: [...free.values()].flat(),
  };
}

/** Refuses while another recipe uses this one, so no recipe silently loses a line. */
export async function deleteRecipe(scope: CompanyScope, ctx: ChangeContext, id: string) {
  const usedBy = await scope.selectFrom("recipe_lines").select("recipe_id").where("sub_recipe_id", "=", id).executeTakeFirst();
  if (usedBy) throw new InputError("Another recipe uses this one. Remove it there first.");
  const onMenu = await scope.selectFrom("menu_item_components").select("menu_item_id").where("recipe_id", "=", id).executeTakeFirst();
  if (onMenu) throw new InputError("A menu item uses this recipe. Remove it from that menu item first.");
  const r = await scope.selectFrom("recipes").select(["name", "prep_ingredient_id"]).where("id", "=", id).executeTakeFirst();
  if (!r) return;
  const label = `Recipe ${r.name}`;
  // A plan still to be made is demand for orders: it is cancelled or finished first. Closed ones go with the recipe, and come back on undo.
  const plans = await scope.selectFrom("production_plans").select(["id", "status"]).where("recipe_id", "=", id).execute();
  if (plans.some((p) => p.status === "planned")) throw new InputError("A plan to make this recipe is still open. Cancel it first.");
  if (r.prep_ingredient_id) {
    if ((await prepStockUnits(scope, r.prep_ingredient_id)).length)
      throw new InputError("This recipe is kept track of in stock. Stop keeping track of it there first.");
    // Its stock history stays: the row it went by is put away with it (and comes back on undo).
    await deleteIngredient(scope, ctx, r.prep_ingredient_id);
  }
  for (const p of plans) await deleteRow(scope, ctx, "production_plans", p.id, label);
  const lines = await scope.selectFrom("recipe_lines").select("id").where("recipe_id", "=", id).execute();
  for (const l of lines) await deleteRow(scope, ctx, "recipe_lines", l.id, label);
  await deleteRow(scope, ctx, "recipes", id, label);
}

export interface RecipeView {
  id: string;
  name: string;
  servings: number;
  /** How much the whole recipe makes, when it says. */
  yield: { qty: number; unit: string } | null;
  /** `handsOnMin`: minutes of work by a person; `restMin`: minutes it then waits (proving, chilling, in the oven). */
  steps: { text: string; imageId?: string; handsOnMin?: number; restMin?: number }[];
  /** Image ids, the main photo first. */
  photos: string[];
  lines: {
    id: string;
    ingredientId: string | null;
    groupId: string | null;
    subRecipeId: string | null;
    /** Name of the ingredient, group or recipe, for showing. */
    name: string;
    qty: number;
    unit: string;
    /** The line's own yield; null when it has none (then the ingredient's usual yield, if any, is used). */
    yieldPercent: number | null;
    /** The ingredient's usual yield, which a line with no yield of its own takes. Null: the ingredient has none, or the line is a recipe. */
    usualYieldPercent: number | null;
    note: string | null;
    /** Left out for roles that may not see costs. */
    costCents?: number | null;
    problem?: CostProblem;
    /** With `units_differ`: the unit the price is for, so the screen can say what does not fit. */
    priceUnit?: string;
    /** Only while the allergen display is switched on (ADR 0028). Shown to every role. */
    allergens?: LineAllergens;
    /** What the line lacks: allergens nobody checked, nutrition left out of the numbers. Shown to every role. */
    gaps?: LineGaps;
  }[];
  /** Left out for roles that may not see costs. */
  totals?: RecipeTotals;
  /** Per serving; for everyone. */
  labels: LabelView;
}

/** A recipe with its lines, and with costs only when `withCosts` (a cook never gets them). */
export async function getRecipe(scope: CompanyScope, id: string, opts: { withCosts: boolean }): Promise<RecipeView | null> {
  const r = await scope.selectFrom("recipes").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) return null;
  const lines = await scope.selectFrom("recipe_lines").selectAll().where("recipe_id", "=", id).orderBy("position").execute();
  const names = new Map<string, string>();
  for (const t of ["ingredients", "ingredient_groups", "recipes"] as const) {
    const ids = lines
      .map((l) => (t === "ingredients" ? l.ingredient_id : t === "ingredient_groups" ? l.group_id : l.sub_recipe_id))
      .filter((x): x is string => !!x);
    if (ids.length)
      for (const row of await scope.selectFrom(t).select(["id", "name"]).where("id", "in", ids).execute()) names.set(row.id, row.name);
  }
  const book = await loadPriceBook(scope);
  const detail = await getAllergenDisplay(scope);
  const view: RecipeView = {
    id: r.id,
    name: r.name,
    servings: r.servings,
    yield: r.yield_qty != null && r.yield_unit ? { qty: r.yield_qty, unit: r.yield_unit } : null,
    steps: r.steps ? JSON.parse(r.steps) : [],
    photos: r.photos ? JSON.parse(r.photos) : [],
    lines: lines.map((l) => ({
      id: l.id,
      ingredientId: l.ingredient_id,
      groupId: l.group_id,
      subRecipeId: l.sub_recipe_id,
      name: names.get((l.ingredient_id ?? l.group_id ?? l.sub_recipe_id)!) ?? "",
      qty: l.qty,
      unit: l.unit,
      yieldPercent: l.yield_percent,
      usualYieldPercent: l.sub_recipe_id ? null : book.usualYield((l.ingredient_id ?? l.group_id)!),
      note: l.note,
    })),
    labels: recipeLabels(book, id, { detail }),
  };
  {
    // What each line lacks (never a price): the marks of the folded ingredient list.
    const recipe = book.recipe(id)!;
    view.lines.forEach((vl, i) => {
      const line = recipe.lines[i]!;
      vl.gaps = lineGaps(book, view.labels.incomplete, line.kind === "recipe" ? { recipeId: line.recipeId } : { ref: line.ref });
    });
  }
  if (detail) {
    const recipe = book.recipe(id)!;
    view.lines.forEach((vl, i) => {
      const line = recipe.lines[i]!;
      // A line the book could not read (no ingredient, no recipe) is not checked, whatever it is.
      vl.allergens = line.kind === "recipe" ? lineAllergens(book, { recipeId: line.recipeId }) : lineAllergens(book, { ref: line.ref });
    });
  }
  if (!opts.withCosts) return view;
  const recipe = book.recipe(id)!;
  view.totals = recipeTotals(book, recipe);
  view.lines.forEach((vl, i) => {
    const line = recipe.lines[i]!;
    const c = line.kind === "recipe" ? subRecipeCost(book, line, {}, [id]) : ingredientLineCost(book, line);
    vl.costCents = c.cents;
    if (c.cents == null) vl.problem = c.problem;
    if (c.problem === "units_differ" && line.kind === "ingredient") {
      const unit = book.pack(line.ref)?.packUnit;
      if (unit) vl.priceUnit = unit;
    }
  });
  return view;
}
