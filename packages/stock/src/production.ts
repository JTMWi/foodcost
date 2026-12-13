import { createHash } from "node:crypto";
import { businessDate, createRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { convertVia, ingredientAmounts, type Bridge, type Held, type IngredientAmount } from "@foodcost/costing";
import { InputError, loadPriceBook } from "@foodcost/kitchen";
import { siteOf } from "./stock.ts";
import { recordUsage, type UsageResult } from "./usage.ts";

/**
 * Production plans (ADR 0031): "make this recipe, this many servings, at this site on this day". An open plan is demand: the order
 * suggestions count what it uses, so what is short is ordered together with what is low. A plan moves no stock; making the food is
 * recorded the way it always was ("made", `recordUsage`).
 */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SERVINGS = 1_000_000;
/** How many days ahead a plan counts when the business has not chosen. */
export const DEFAULT_LOOK_AHEAD_DAYS = 7;
export const PLAN_STATUSES = ["planned", "done", "cancelled"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export interface PlanView {
  id: string;
  recipeId: string;
  recipeName: string;
  siteId: string;
  day: string;
  servings: number;
  status: PlanStatus;
  note: string | null;
  /** Who it is given to, and the task given for it: set by the route that gives a plan (tasks add-on); stock only keeps them. */
  staffId: string | null;
  assignmentId: string | null;
  /** An open plan whose day is past. It still counts, and is marked. */
  overdue: boolean;
}

export interface PlanInput {
  recipeId?: unknown;
  siteId?: unknown;
  day?: unknown;
  servings?: unknown;
  note?: unknown;
  staffId?: unknown;
}

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function validDay(v: unknown): v is string {
  return typeof v === "string" && ISO_DAY.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
}

/** Today at a site, by its own clock and business day. */
export function siteToday(site: { time_zone: string; business_day_starts_minute: number }, now = Date.now()): string {
  return businessDate(now, site.time_zone, site.business_day_starts_minute);
}

function cleanServings(v: unknown): number {
  const n = Number(v);
  if (!(n > 0 && n <= MAX_SERVINGS)) throw new InputError("Enter how many servings to make, more than 0.", "servings");
  return n;
}
function cleanNote(v: unknown): string | null {
  if (v == null) return null;
  const t = String(v).trim().replace(/\s+/g, " ");
  if (t.length > 200) throw new InputError("Keep the note under 200 characters.", "note");
  return t || null;
}
function cleanDay(v: unknown): string {
  if (!validDay(v)) throw new InputError("Choose the day it is to be made.", "day");
  return v;
}

function view(
  r: {
    id: string;
    recipe_id: string;
    site_id: string;
    day: string;
    servings: number;
    status: string;
    note: string | null;
    staff_id: string | null;
    assignment_id: string | null;
  },
  name: string,
  today: string,
): PlanView {
  const status = r.status as PlanStatus;
  return {
    id: r.id,
    recipeId: r.recipe_id,
    recipeName: name,
    siteId: r.site_id,
    day: r.day,
    servings: r.servings,
    status,
    note: r.note,
    staffId: r.staff_id,
    assignmentId: r.assignment_id,
    overdue: status === "planned" && r.day < today,
  };
}

/** Plans, soonest first. `open` keeps only the ones still to be made. */
export async function listPlans(
  scope: CompanyScope,
  opts: { siteId?: string | null; recipeId?: string | null; open?: boolean; now?: number } = {},
): Promise<PlanView[]> {
  let q = scope
    .selectFrom("production_plans")
    .innerJoin("recipes", "recipes.id", "production_plans.recipe_id")
    .innerJoin("sites", "sites.id", "production_plans.site_id")
    .select([
      "production_plans.id",
      "production_plans.recipe_id",
      "production_plans.site_id",
      "production_plans.day",
      "production_plans.servings",
      "production_plans.status",
      "production_plans.note",
      "production_plans.staff_id",
      "production_plans.assignment_id",
      "recipes.name",
      "sites.time_zone",
      "sites.business_day_starts_minute",
    ]);
  if (opts.siteId) q = q.where("production_plans.site_id", "=", opts.siteId);
  if (opts.recipeId) q = q.where("production_plans.recipe_id", "=", opts.recipeId);
  if (opts.open) q = q.where("production_plans.status", "=", "planned");
  const rows = await q.orderBy("production_plans.day").orderBy("production_plans.created_at").orderBy("production_plans.id").execute();
  return rows.map((r) => view(r, r.name, siteToday(r, opts.now)));
}

export async function createPlan(scope: CompanyScope, ctx: ChangeContext, input: PlanInput): Promise<PlanView> {
  const recipe =
    typeof input.recipeId === "string"
      ? await scope.selectFrom("recipes").select(["id", "name"]).where("id", "=", input.recipeId).executeTakeFirst()
      : undefined;
  if (!recipe) throw new InputError("Choose a recipe.", "recipeId");
  const site = await siteOf(scope, typeof input.siteId === "string" ? input.siteId : null);
  const row = {
    id: crypto.randomUUID(),
    recipe_id: recipe.id,
    site_id: site.id,
    day: cleanDay(input.day),
    servings: cleanServings(input.servings),
    status: "planned",
    note: cleanNote(input.note),
    created_at: ctx.now ?? Date.now(),
    created_by: ctx.userId,
    closed_at: null,
    staff_id: await cleanStaff(scope, input.staffId),
    assignment_id: null,
  };
  await createRow(scope, ctx, "production_plans", row, `Plan to make ${recipe.name}`);
  return view(row, recipe.name, siteToday(site, ctx.now));
}

/** Someone from the staff list, or nobody. */
async function cleanStaff(scope: CompanyScope, v: unknown): Promise<string | null> {
  if (v == null || v === "") return null;
  const person =
    typeof v === "string"
      ? await scope.selectFrom("staff").select("id").where("id", "=", v).where("archived_at", "is", null).executeTakeFirst()
      : undefined;
  if (!person) throw new InputError("Choose someone from the staff list.", "staffId");
  return person.id;
}

async function openPlan(scope: CompanyScope, id: string) {
  const row = await scope
    .selectFrom("production_plans")
    .innerJoin("recipes", "recipes.id", "production_plans.recipe_id")
    .select(["production_plans.id", "production_plans.status", "recipes.name"])
    .where("production_plans.id", "=", id)
    .executeTakeFirst();
  if (!row) throw new InputError("That plan doesn't exist any more.", "id");
  if (row.status !== "planned") throw new InputError("That plan is already closed.", "id");
  return row;
}

/** Changes the day, the servings, the note or the site of a plan that is still open. */
export async function updatePlan(scope: CompanyScope, ctx: ChangeContext, id: string, input: PlanInput): Promise<void> {
  const row = await openPlan(scope, id);
  const patch: { day?: string; servings?: number; note?: string | null; site_id?: string; staff_id?: string | null } = {};
  if (input.staffId !== undefined) patch.staff_id = await cleanStaff(scope, input.staffId);
  if (input.day !== undefined) patch.day = cleanDay(input.day);
  if (input.servings !== undefined) patch.servings = cleanServings(input.servings);
  if (input.note !== undefined) patch.note = cleanNote(input.note);
  if (input.siteId !== undefined) patch.site_id = (await siteOf(scope, typeof input.siteId === "string" ? input.siteId : null)).id;
  await updateRow(scope, ctx, "production_plans", id, patch, `Change the plan for ${row.name}`);
}

/** The task given for a plan (or none): kept by the route that gives plans, which is the one place that knows tasks. */
export async function setPlanAssignment(scope: CompanyScope, ctx: ChangeContext, id: string, assignmentId: string | null): Promise<void> {
  await updateRow(scope, ctx, "production_plans", id, { assignment_id: assignmentId }, "Task given for a plan");
}

/** One plan as the routes need it to give it: what, where, when, to whom, and the task already given. */
export async function getPlan(scope: CompanyScope, id: string): Promise<PlanView & { recipeName: string }> {
  const row = (await listPlans(scope)).find((p) => p.id === id);
  if (!row) throw new InputError("That plan doesn't exist any more.", "id");
  return row;
}

/** A plan nobody will make: it stops counting and stays as a record. */
export async function cancelPlan(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = await openPlan(scope, id);
  await updateRow(
    scope,
    ctx,
    "production_plans",
    id,
    { status: "cancelled", closed_at: ctx.now ?? Date.now() },
    `Cancel the plan for ${row.name}`,
  );
}

/** What one open plan takes of one ingredient, in the recipe's own units. */
export interface PlanUse {
  plan: PlanView;
  ingredientId: string;
  amounts: IngredientAmount[];
}

/**
 * What the open plans of a site that fall within the look-ahead (and the overdue ones) take of each ingredient. Recipes the site keeps
 * ready-made are taken from that stock, like when they are made; groups come from their default ingredient. Nothing is looked up per plan.
 */
export async function planUses(
  scope: CompanyScope,
  siteId: string,
  opts: { lookAheadDays?: number; now?: number } = {},
): Promise<{ uses: PlanUse[]; nutrition: (ingredientId: string) => Bridge | null; plans: PlanView[] }> {
  const site = await siteOf(scope, siteId);
  const today = siteToday(site, opts.now);
  const until = addDays(today, opts.lookAheadDays ?? DEFAULT_LOOK_AHEAD_DAYS);
  const plans = (await listPlans(scope, { siteId: site.id, open: true, now: opts.now })).filter((p) => p.day <= until);
  const book = await loadPriceBook(scope);
  if (!plans.length) return { uses: [], nutrition: (id) => book.nutrition(id), plans };
  const heldHere = new Set(
    (
      await scope
        .selectFrom("stock_items")
        .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
        .select("stock_items.ingredient_id")
        .where("stock_items.site_id", "=", site.id)
        .where("stock_items.archived_at", "is", null)
        .where("ingredients.kind", "=", "prep")
        .execute()
    ).map((r) => r.ingredient_id),
  );
  const held: Held = (recipeId) => {
    const ref = book.prepOf(recipeId);
    return ref && heldHere.has(ref) ? ref : null;
  };
  const groups = new Map(
    (await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute()).map((g) => [
      g.id,
      g.default_ingredient_id,
    ]),
  );
  const uses: PlanUse[] = [];
  for (const plan of plans) {
    const x = ingredientAmounts(book, plan.recipeId, plan.servings, [], held);
    const per = new Map<string, IngredientAmount[]>();
    for (const a of x.amounts) {
      const id = groups.has(a.ref) ? groups.get(a.ref) : a.ref;
      if (!id) continue;
      per.set(id, [...(per.get(id) ?? []), a]);
    }
    for (const [ingredientId, amounts] of per) uses.push({ plan, ingredientId, amounts });
  }
  return { uses, nutrition: (id) => book.nutrition(id), plans };
}

/** One use in the stock unit of an item, or null when its unit cannot be turned into it. */
export function useInUnit(use: PlanUse, unit: string, nutrition: Bridge | null): number | null {
  let total = 0;
  for (const a of use.amounts) {
    const c = convertVia(a.qty, a.unit, unit, nutrition);
    if (c == null) return null;
    total += c;
  }
  return total;
}

/** The id of the "made" event of a plan: the same plan always gives the same one, so recording it twice is recorded once. */
export function planEventId(planId: string): string {
  const h = createHash("sha1").update(`production-plan-made:${planId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Finishes a plan. Two explicit ways, never an automatic stock-off: `record` books the servings as made at the plan's site through
 * `recordUsage` (the ingredients come off stock, a recipe kept ready-made goes into its own), with an event id derived from the plan;
 * otherwise the plan is closed as it is, for what was already recorded by hand. Either way the plan stops counting as demand.
 */
export async function finishPlan(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  opts: { record: boolean; userId: string | null },
): Promise<UsageResult | null> {
  const row = await openPlan(scope, id);
  const plan = await getPlan(scope, id);
  let result: UsageResult | null = null;
  if (opts.record) {
    result = await recordUsage(scope, {
      kind: "made",
      recipeId: plan.recipeId,
      qty: plan.servings,
      siteId: plan.siteId,
      eventId: planEventId(id),
      note: plan.note,
      userId: opts.userId,
    });
  }
  await updateRow(
    scope,
    ctx,
    "production_plans",
    id,
    { status: "done", closed_at: ctx.now ?? Date.now() },
    `${opts.record ? "Prepped" : "Finish"} the plan for ${row.name}`,
  );
  return result;
}
