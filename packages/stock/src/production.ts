import { createHash } from "node:crypto";
import { businessDate, createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { convertVia, ingredientAmounts, type Bridge, type Held, type IngredientAmount } from "@foodcost/costing";
import { InputError, loadPriceBook } from "@foodcost/kitchen";
import { siteOf } from "./stock.ts";
import { transferRecipe, type TransferResult } from "./transfer.ts";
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

/** One task of a plan (phase 7): steps `from` to `to` of the recipe (counted from 0), for a person, on a day and time. Plain data kept by the route that gives plans. */
export interface PlanPart {
  from: number;
  to: number;
  staffId: string | null;
  /** The department the task is for (an id from the tasks add-on's list), if any. */
  department?: string | null;
  day: string;
  start: string | null;
  assignmentId: string | null;
}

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
  /** The tasks made for the plan by splitting its recipe (phase 7); empty when none were made that way. */
  parts: PlanPart[];
  /** An open plan whose day is past. It still counts, and is marked. */
  overdue: boolean;
  /** Parts of the batch that go on to other sites (central kitchen, phase 6). `servings` is the whole batch, these included. */
  shares: ShareView[];
}

export interface ShareView {
  id: string;
  siteId: string;
  siteName: string;
  servings: number;
  /** When it was sent (stock moved); null while it waits. */
  sentAt: number | null;
}

export interface PlanInput {
  recipeId?: unknown;
  siteId?: unknown;
  day?: unknown;
  servings?: unknown;
  note?: unknown;
  staffId?: unknown;
  /** The whole list of shares for other sites: [{ siteId, servings }]. Left out, the shares stay as they are. */
  shares?: unknown;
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

function readParts(text: string | null): PlanPart[] {
  if (!text) return [];
  try {
    const list = JSON.parse(text) as unknown;
    return Array.isArray(list) ? (list as PlanPart[]) : [];
  } catch {
    return [];
  }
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
    task_parts?: string | null;
  },
  name: string,
  today: string,
  shares: ShareView[] = [],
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
    parts: readParts(r.task_parts ?? null),
    overdue: status === "planned" && r.day < today,
    shares,
  };
}

/** The shares of these plans, by plan. */
async function sharesOf(scope: CompanyScope, planIds: string[]): Promise<Map<string, ShareView[]>> {
  const out = new Map<string, ShareView[]>();
  if (!planIds.length) return out;
  const rows = await scope
    .selectFrom("production_plan_shares")
    .innerJoin("sites", "sites.id", "production_plan_shares.site_id")
    .select([
      "production_plan_shares.id",
      "production_plan_shares.plan_id",
      "production_plan_shares.site_id",
      "production_plan_shares.servings",
      "production_plan_shares.sent_at",
      "sites.name",
    ])
    .where("production_plan_shares.plan_id", "in", planIds)
    .orderBy("production_plan_shares.created_at")
    .orderBy("production_plan_shares.id")
    .execute();
  for (const r of rows)
    out.set(r.plan_id, [
      ...(out.get(r.plan_id) ?? []),
      { id: r.id, siteId: r.site_id, siteName: r.name, servings: r.servings, sentAt: r.sent_at },
    ]);
  return out;
}

/** Plans, soonest first. `open` keeps only the ones still to be made. */
export async function listPlans(
  scope: CompanyScope,
  opts: { siteId?: string | null; recipeId?: string | null; open?: boolean; owing?: boolean; now?: number } = {},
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
      "production_plans.task_parts",
      "recipes.name",
      "sites.time_zone",
      "sites.business_day_starts_minute",
    ]);
  if (opts.siteId) q = q.where("production_plans.site_id", "=", opts.siteId);
  if (opts.recipeId) q = q.where("production_plans.recipe_id", "=", opts.recipeId);
  // `owing`: also a finished plan that still has shares to send (it is no demand, but there is something left to do).
  if (opts.open && opts.owing)
    q = q.where((eb) =>
      eb.or([
        eb("production_plans.status", "=", "planned"),
        eb.and([
          eb("production_plans.status", "=", "done"),
          eb.exists(
            eb
              .selectFrom("production_plan_shares")
              .select("production_plan_shares.id")
              .whereRef("production_plan_shares.plan_id", "=", "production_plans.id")
              // Still to send, or sent in the last two days: a send made by mistake can then be taken back from the list.
              .where((sb) =>
                sb.or([
                  sb("production_plan_shares.sent_at", "is", null),
                  sb("production_plan_shares.sent_at", ">", (opts.now ?? Date.now()) - 2 * 86_400_000),
                ]),
              ),
          ),
        ]),
      ]),
    );
  else if (opts.open) q = q.where("production_plans.status", "=", "planned");
  const rows = await q.orderBy("production_plans.day").orderBy("production_plans.created_at").orderBy("production_plans.id").execute();
  const shares = await sharesOf(
    scope,
    rows.map((r) => r.id),
  );
  return rows.map((r) => view(r, r.name, siteToday(r, opts.now), shares.get(r.id)));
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
    task_parts: null,
  };
  await createRow(scope, ctx, "production_plans", row, `Plan to make ${recipe.name}`);
  if (input.shares !== undefined) await setShares(scope, ctx, row.id, input.shares);
  return view(row, recipe.name, siteToday(site, ctx.now), (await sharesOf(scope, [row.id])).get(row.id));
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
  // The shares are the plan's own: they follow a changed batch or making site, or are replaced by the list that was sent.
  if (input.shares !== undefined) await setShares(scope, ctx, id, input.shares);
  else if (patch.servings !== undefined || patch.site_id !== undefined) await setShares(scope, ctx, id, undefined);
}

const SHARE_LABEL = "Share of a plan for another site";

/**
 * Sets what part of a plan's batch goes to other sites. `list` is the whole list of { siteId, servings }; left out, the shares that
 * are there are only checked against the plan as it is now. A share already sent can't change or go: the stock has moved.
 * The batch is made at the plan's site, which keeps the recipe ready-made, as does every site that gets a share.
 */
async function setShares(scope: CompanyScope, ctx: ChangeContext, planId: string, list: unknown): Promise<void> {
  const plan = await scope
    .selectFrom("production_plans")
    .select(["id", "recipe_id", "site_id", "servings"])
    .where("id", "=", planId)
    .executeTakeFirstOrThrow();
  const current = await scope.selectFrom("production_plan_shares").selectAll().where("plan_id", "=", planId).execute();
  const wanted = new Map<string, number>();
  if (list === undefined) for (const c of current) wanted.set(c.site_id, c.servings);
  else {
    if (!Array.isArray(list)) throw new InputError("Send the shares as a list.", "shares");
    for (const x of list) {
      const siteId = typeof x?.siteId === "string" ? x.siteId : "";
      const servings = Number(x?.servings);
      if (!siteId) throw new InputError("Choose the site each share goes to.", "shares");
      if (!(servings > 0 && servings <= MAX_SERVINGS))
        throw new InputError("Enter how many servings each share is, more than 0.", "shares");
      if (wanted.has(siteId)) throw new InputError("Give each site only one share.", "shares");
      wanted.set(siteId, servings);
    }
  }
  for (const c of current.filter((x) => x.sent_at != null)) {
    if (!wanted.has(c.site_id) || wanted.get(c.site_id) !== c.servings)
      throw new InputError("A share that was already sent can't be changed or taken away: the stock has moved.", "shares");
  }
  let total = 0;
  for (const v of wanted.values()) total += v;
  if (total > plan.servings + 1e-9)
    throw new InputError(`The shares add up to ${total} servings, more than the ${plan.servings} servings made.`, "shares", {
      key: "The shares add up to {{total}} servings, more than the {{servings}} servings made.",
      values: { total, servings: plan.servings },
    });
  if (wanted.size) {
    if (wanted.has(plan.site_id)) throw new InputError("A share goes to another site than the one that makes it.", "shares");
    const book = await loadPriceBook(scope);
    const ref = book.prepOf(plan.recipe_id);
    const recipe = book.recipe(plan.recipe_id);
    if (!ref || !recipe?.yield)
      throw new InputError(
        "A recipe has to say how much it makes (and be kept in stock ready-made) before part of it can be sent to another site.",
        "shares",
      );
    const sites = await scope
      .selectFrom("sites")
      .select(["id", "name", "archived_at"])
      .where("id", "in", [plan.site_id, ...wanted.keys()])
      .execute();
    const held = new Set(
      (
        await scope
          .selectFrom("stock_items")
          .select("site_id")
          .where("ingredient_id", "=", ref)
          .where("archived_at", "is", null)
          .where("site_id", "in", [plan.site_id, ...wanted.keys()])
          .execute()
      ).map((r) => r.site_id),
    );
    const rname = (await scope.selectFrom("recipes").select("name").where("id", "=", plan.recipe_id).executeTakeFirstOrThrow()).name;
    for (const id of [plan.site_id, ...wanted.keys()]) {
      const site = sites.find((x) => x.id === id);
      if (!site || site.archived_at != null) throw new InputError("Choose a site that is in use.", "shares");
      if (!held.has(id))
        throw new InputError(`${rname} is not kept in stock at ${site.name}. Keep it there first.`, "shares", {
          key: "{{rname}} is not kept in stock at {{name}}. Keep it there first.",
          values: { rname, name: site.name },
        });
    }
  }
  const now = ctx.now ?? Date.now();
  for (const c of current) {
    const v = wanted.get(c.site_id);
    if (v == null) await deleteRow(scope, ctx, "production_plan_shares", c.id, SHARE_LABEL);
    else if (v !== c.servings) await updateRow(scope, ctx, "production_plan_shares", c.id, { servings: v }, SHARE_LABEL);
  }
  for (const [siteId, servings] of wanted)
    if (!current.some((c) => c.site_id === siteId))
      await createRow(
        scope,
        ctx,
        "production_plan_shares",
        { id: crypto.randomUUID(), plan_id: planId, site_id: siteId, servings, sent_at: null, sent_by: null, created_at: now },
        SHARE_LABEL,
      );
}

/**
 * Sends the shares of a plan that are still waiting (or just `onlyShareId`): the batch goes from the making site's own stock to each
 * receiving site's, through `transferRecipe`. A plan can be sent while open or after it was finished, never after it was cancelled.
 * Sending moves stock, so it is never undone from the history, and a share is sent once.
 */
export async function sendShares(
  scope: CompanyScope,
  id: string,
  opts: { onlyShareId?: string | null; userId: string | null; now?: number },
): Promise<{ sent: { shareId: string; siteName: string; result: TransferResult }[] }> {
  const plan = await getPlan(scope, id);
  if (plan.status === "cancelled") throw new InputError("That plan was cancelled.", "id");
  const waiting = plan.shares.filter((s) => s.sentAt == null && (!opts.onlyShareId || s.id === opts.onlyShareId));
  if (opts.onlyShareId && !plan.shares.some((s) => s.id === opts.onlyShareId))
    throw new InputError("That share doesn't exist any more.", "shareId");
  if (!waiting.length) throw new InputError("Nothing is waiting to be sent.", "id");
  const sent: { shareId: string; siteName: string; result: TransferResult }[] = [];
  for (const share of waiting) {
    const result = await transferRecipe(scope, {
      recipeId: plan.recipeId,
      fromSiteId: plan.siteId,
      toSiteId: share.siteId,
      servings: share.servings,
      shareId: share.id,
      userId: opts.userId,
      note: `${plan.recipeName}, plan of ${plan.day}`,
    });
    await scope
      .updateTable("production_plan_shares")
      .set({ sent_at: opts.now ?? Date.now(), sent_by: opts.userId })
      .where("id", "=", share.id)
      .execute();
    sent.push({ shareId: share.id, siteName: share.siteName, result });
  }
  return { sent };
}

/** The task given for a plan (or none): kept by the route that gives plans, which is the one place that knows tasks. */
export async function setPlanAssignment(scope: CompanyScope, ctx: ChangeContext, id: string, assignmentId: string | null): Promise<void> {
  await updateRow(scope, ctx, "production_plans", id, { assignment_id: assignmentId }, "Task given for a plan");
}

/** The tasks made for a plan, or none (null): kept by the route that gives plans, like the single task above. */
export async function setPlanParts(scope: CompanyScope, ctx: ChangeContext, id: string, parts: PlanPart[] | null): Promise<void> {
  await updateRow(
    scope,
    ctx,
    "production_plans",
    id,
    { task_parts: parts?.length ? JSON.stringify(parts) : null },
    "Task given for a plan",
  );
}

/**
 * The servings of the batch a given task belongs to: the plan that was given as this task, whole or as one of its parts. Null for a
 * task that comes from no plan. A screen uses it to show a recipe's amounts for the batch; plain data, it changes nothing.
 */
export async function batchOfAssignment(scope: CompanyScope, assignmentId: string): Promise<{ recipeId: string; servings: number } | null> {
  const whole = await scope
    .selectFrom("production_plans")
    .select(["recipe_id", "servings"])
    .where("assignment_id", "=", assignmentId)
    .executeTakeFirst();
  if (whole) return { recipeId: whole.recipe_id, servings: whole.servings };
  // A plan given in parts keeps its assignment ids in a JSON list; the id is long and random, so a text match finds the few rows to read.
  const rows = await scope
    .selectFrom("production_plans")
    .select(["recipe_id", "servings", "task_parts"])
    .where("task_parts", "like", `%${assignmentId.replace(/[%_\\]/g, "")}%`)
    .execute();
  const found = rows.find((r) => readParts(r.task_parts ?? null).some((p) => p.assignmentId === assignmentId));
  return found ? { recipeId: found.recipe_id, servings: found.servings } : null;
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
  opts: {
    record: boolean;
    userId: string | null;
    /** Where a recipe kept ready-made is put (default: its first place). */ locationId?: string | null;
  },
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
      locationId: opts.locationId ?? null,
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

/**
 * Takes a sent share back (the send was a mistake): the same amount goes from the receiving site back to the making site, as a second
 * transfer with its own two events, and the share waits to be sent again under a new id (so a later send is a new transfer). Refused
 * when the receiving site no longer has that much: it was used, and a count or a correction there comes first.
 */
export async function takeBackShare(
  scope: CompanyScope,
  id: string,
  shareId: string,
  opts: { userId: string | null; now?: number },
): Promise<{ siteName: string; result: TransferResult }> {
  const plan = await getPlan(scope, id);
  const share = plan.shares.find((s) => s.id === shareId);
  if (!share) throw new InputError("That share doesn't exist any more.", "shareId");
  if (share.sentAt == null) throw new InputError("That share was not sent, so there is nothing to take back.", "shareId");
  const result = await transferRecipe(scope, {
    recipeId: plan.recipeId,
    fromSiteId: share.siteId,
    toSiteId: plan.siteId,
    servings: share.servings,
    shareId: `${share.id}:back`,
    userId: opts.userId,
    note: `Taken back: ${plan.recipeName}, plan of ${plan.day}`,
  });
  await scope.deleteFrom("production_plan_shares").where("id", "=", share.id).execute();
  await scope
    .insertInto("production_plan_shares", {
      id: crypto.randomUUID(),
      plan_id: plan.id,
      site_id: share.siteId,
      servings: share.servings,
      sent_at: null,
      sent_by: null,
      created_at: opts.now ?? Date.now(),
    })
    .execute();
  return { siteName: share.siteName, result };
}
