import { createRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError, loadPriceBook } from "@foodcost/kitchen";
import { createPlan, getPlan, updatePlan, validDay, type PlanView } from "./production.ts";

/**
 * A site asks another site to make a batch for it (ADR 0031, the central kitchen). An ask is only a question: it moves no stock and
 * is no demand, so nothing is ordered for it. Saying yes puts it into a production plan at the making site as a share for the asking
 * site (a plan of that recipe on that day gets bigger by the amount, otherwise a new plan is made); from there on it is a plan like
 * any other. Saying no, or taking the ask back, closes it.
 */

export const REQUEST_STATUSES = ["asked", "accepted", "refused", "withdrawn"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
const MAX_SERVINGS = 1_000_000;
/** How long an answered ask stays on the list, so the site that asked sees the answer. */
const ANSWER_SHOWN_MS = 7 * 86_400_000;

export interface RequestView {
  id: string;
  recipeId: string;
  recipeName: string;
  /** The site that asks. */
  siteId: string;
  siteName: string;
  /** The site asked to make it. */
  fromSiteId: string;
  fromSiteName: string;
  day: string;
  servings: number;
  note: string | null;
  status: RequestStatus;
  /** The plan it went into, once accepted, and the day that plan is for (it may differ from the day asked). */
  planId: string | null;
  planDay: string | null;
  answerNote: string | null;
  askedAt: number;
  answeredAt: number | null;
}

export interface RequestInput {
  recipeId?: unknown;
  siteId?: unknown;
  fromSiteId?: unknown;
  day?: unknown;
  servings?: unknown;
  note?: unknown;
}

function cleanNote(v: unknown, field: string): string | null {
  if (v == null) return null;
  const t = String(v).trim().replace(/\s+/g, " ");
  if (t.length > 200) throw new InputError("Keep the note under 200 characters.", field);
  return t || null;
}

/** Asks, soonest first: the ones still waiting, and the answered ones of the last week. `siteId` keeps those a site asked or is asked. */
export async function listRequests(
  scope: CompanyScope,
  opts: { siteId?: string | null; recipeId?: string | null; waiting?: boolean; now?: number } = {},
): Promise<RequestView[]> {
  const now = opts.now ?? Date.now();
  // The scoped query builder takes no table aliases, so the names (two sites per ask) are looked up after.
  let q = scope.selectFrom("production_requests").selectAll();
  if (opts.siteId) q = q.where((eb) => eb.or([eb("site_id", "=", opts.siteId!), eb("from_site_id", "=", opts.siteId!)]));
  if (opts.recipeId) q = q.where("recipe_id", "=", opts.recipeId);
  if (opts.waiting) q = q.where("status", "=", "asked");
  else q = q.where((eb) => eb.or([eb("status", "=", "asked"), eb("answered_at", ">", now - ANSWER_SHOWN_MS)]));
  const rows = await q.orderBy("day").orderBy("asked_at").orderBy("id").execute();
  if (!rows.length) return [];
  const siteNames = new Map((await scope.selectFrom("sites").select(["id", "name"]).execute()).map((x) => [x.id, x.name]));
  const recipeNames = new Map(
    (
      await scope
        .selectFrom("recipes")
        .select(["id", "name"])
        .where("id", "in", [...new Set(rows.map((r) => r.recipe_id))])
        .execute()
    ).map((x) => [x.id, x.name]),
  );
  const planIds = [...new Set(rows.flatMap((r) => (r.plan_id ? [r.plan_id] : [])))];
  const planDays = new Map(
    planIds.length
      ? (await scope.selectFrom("production_plans").select(["id", "day"]).where("id", "in", planIds).execute()).map((x) => [x.id, x.day])
      : [],
  );
  return rows.map((r) => ({
    id: r.id,
    recipeId: r.recipe_id,
    recipeName: recipeNames.get(r.recipe_id) ?? "",
    siteId: r.site_id,
    siteName: siteNames.get(r.site_id) ?? "",
    fromSiteId: r.from_site_id,
    fromSiteName: siteNames.get(r.from_site_id) ?? "",
    day: r.day,
    servings: r.servings,
    note: r.note,
    status: r.status as RequestStatus,
    planId: r.plan_id,
    planDay: r.plan_id ? (planDays.get(r.plan_id) ?? null) : null,
    answerNote: r.answer_note,
    askedAt: r.asked_at,
    answeredAt: r.answered_at,
  }));
}

/**
 * One site asks another for a batch. Both must keep the recipe ready-made, as a share needs (checked here so the answer "yes" does
 * not fail later), and the recipe must say how much it makes.
 */
export async function askForBatch(scope: CompanyScope, ctx: ChangeContext, input: RequestInput): Promise<RequestView> {
  const recipe =
    typeof input.recipeId === "string"
      ? await scope.selectFrom("recipes").select(["id", "name"]).where("id", "=", input.recipeId).executeTakeFirst()
      : undefined;
  if (!recipe) throw new InputError("Choose a recipe.", "recipeId");
  const siteId = typeof input.siteId === "string" ? input.siteId : "";
  const fromSiteId = typeof input.fromSiteId === "string" ? input.fromSiteId : "";
  if (!siteId) throw new InputError("Choose the site that needs it.", "siteId");
  if (!fromSiteId) throw new InputError("Choose the site to ask.", "fromSiteId");
  if (siteId === fromSiteId) throw new InputError("Ask another site than the one that needs it.", "fromSiteId");
  const sites = await scope.selectFrom("sites").select(["id", "name", "archived_at"]).where("id", "in", [siteId, fromSiteId]).execute();
  for (const [id, field] of [
    [siteId, "siteId"],
    [fromSiteId, "fromSiteId"],
  ] as const) {
    const site = sites.find((x) => x.id === id);
    if (!site || site.archived_at != null) throw new InputError("Choose a site that is in use.", field);
  }
  if (!validDay(input.day)) throw new InputError("Choose the day it is needed.", "day");
  const servings = Number(input.servings);
  if (!(servings > 0 && servings <= MAX_SERVINGS)) throw new InputError("Enter how many servings are needed, more than 0.", "servings");
  const book = await loadPriceBook(scope);
  const ref = book.prepOf(recipe.id);
  if (!ref || !book.recipe(recipe.id)?.yield)
    throw new InputError(
      "A recipe has to say how much it makes (and be kept in stock ready-made) before another site can be asked to make it.",
      "recipeId",
    );
  const held = new Set(
    (
      await scope
        .selectFrom("stock_items")
        .select("site_id")
        .where("ingredient_id", "=", ref)
        .where("archived_at", "is", null)
        .where("site_id", "in", [siteId, fromSiteId])
        .execute()
    ).map((r) => r.site_id),
  );
  for (const id of [fromSiteId, siteId])
    if (!held.has(id))
      throw new InputError(
        `${recipe.name} is not kept in stock at ${sites.find((x) => x.id === id)!.name}. Keep it there first.`,
        id === siteId ? "siteId" : "fromSiteId",
        {
          key: "{{name}} is not kept in stock at {{name2}}. Keep it there first.",
          values: { name: recipe.name, name2: sites.find((x) => x.id === id)!.name },
        },
      );
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "production_requests",
    {
      id,
      recipe_id: recipe.id,
      site_id: siteId,
      from_site_id: fromSiteId,
      day: input.day,
      servings,
      note: cleanNote(input.note, "note"),
      status: "asked",
      plan_id: null,
      answer_note: null,
      asked_by: ctx.userId,
      asked_at: ctx.now ?? Date.now(),
      answered_by: null,
      answered_at: null,
    },
    `Ask for ${recipe.name}`,
  );
  return getRequest(scope, id);
}

export async function getRequest(scope: CompanyScope, id: string): Promise<RequestView> {
  const row = await scope.selectFrom("production_requests").select(["id", "recipe_id"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That ask doesn't exist any more.", "id");
  // Read through the list so there is one shape; `now: 0` keeps an old answer in.
  const all = await listRequests(scope, { recipeId: row.recipe_id, now: 0 });
  return all.find((r) => r.id === id)!;
}

async function waitingRequest(scope: CompanyScope, id: string): Promise<RequestView> {
  const ask = await getRequest(scope, id);
  if (ask.status !== "asked") throw new InputError("That ask was already answered.", "id");
  return ask;
}

/**
 * Says yes: the amount goes into a plan at the making site as a share for the site that asked. An open plan of the recipe there on
 * that day grows by the amount (its share for that site too); otherwise a new plan is made. `day` moves it to another day than asked.
 * Returns the plan, and the plan as it was when it already existed (so whoever gives its tasks can bring them along).
 */
export async function acceptRequest(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  opts: { day?: unknown; note?: unknown } = {},
): Promise<{ plan: PlanView; before: PlanView | null }> {
  const ask = await waitingRequest(scope, id);
  let day = ask.day;
  if (opts.day != null && opts.day !== "") {
    if (!validDay(opts.day)) throw new InputError("Choose the day it is to be made.", "day");
    day = opts.day;
  }
  const existing = await scope
    .selectFrom("production_plans")
    .select("id")
    .where("recipe_id", "=", ask.recipeId)
    .where("site_id", "=", ask.fromSiteId)
    .where("day", "=", day)
    .where("status", "=", "planned")
    .orderBy("created_at")
    .orderBy("id")
    .executeTakeFirst();
  let planId: string;
  let before: PlanView | null = null;
  if (existing) {
    before = await getPlan(scope, existing.id);
    const mine = before.shares.find((s) => s.siteId === ask.siteId);
    if (mine?.sentAt != null)
      throw new InputError(
        `The plan for ${day} already sent its share to ${ask.siteName}. Choose another day, or make a new plan for it.`,
        "day",
        {
          key: "The plan for {{day}} already sent its share to {{siteName}}. Choose another day, or make a new plan for it.",
          values: { day, siteName: ask.siteName },
        },
      );
    const shares = [
      ...before.shares.filter((s) => s.siteId !== ask.siteId).map((s) => ({ siteId: s.siteId, servings: s.servings })),
      { siteId: ask.siteId, servings: (mine?.servings ?? 0) + ask.servings },
    ];
    await updatePlan(scope, ctx, existing.id, { servings: before.servings + ask.servings, shares });
    planId = existing.id;
  } else {
    const made = await createPlan(scope, ctx, {
      recipeId: ask.recipeId,
      siteId: ask.fromSiteId,
      day,
      servings: ask.servings,
      note: ask.note,
      shares: [{ siteId: ask.siteId, servings: ask.servings }],
    });
    planId = made.id;
  }
  await updateRow(
    scope,
    ctx,
    "production_requests",
    id,
    {
      status: "accepted",
      plan_id: planId,
      answer_note: cleanNote(opts.note, "note"),
      answered_by: ctx.userId,
      answered_at: ctx.now ?? Date.now(),
    },
    `Say yes to ${ask.siteName} asking for ${ask.recipeName}`,
  );
  return { plan: await getPlan(scope, planId), before };
}

/** Says no (the making site), or takes the ask back (the site that asked). Nothing else changes. */
export async function closeRequest(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  how: "refused" | "withdrawn",
  note?: unknown,
): Promise<void> {
  const ask = await waitingRequest(scope, id);
  await updateRow(
    scope,
    ctx,
    "production_requests",
    id,
    { status: how, answer_note: cleanNote(note, "note"), answered_by: ctx.userId, answered_at: ctx.now ?? Date.now() },
    how === "refused" ? `Say no to ${ask.siteName} asking for ${ask.recipeName}` : `Take back the ask for ${ask.recipeName}`,
  );
}
