import type { CompanyScope } from "@foodcost/db";
import { getLookAheadDays } from "@foodcost/kitchen";
import { siteOf } from "./stock.ts";
import { planUses, useInUnit, type PlanUse, type PlanView } from "./production.ts";

/** ADR 0031, phase 5: what the suggested order list cannot say by itself about open production plans. */

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

export interface NoteIssuePlan {
  id: string;
  recipeName: string;
  day: string;
  servings: number;
  overdue: boolean;
}
const planOf = (p: PlanView): NoteIssuePlan => ({
  id: p.id,
  recipeName: p.recipeName,
  day: p.day,
  servings: p.servings,
  overdue: p.overdue,
});
const sortedPlans = (uses: PlanUse[]): NoteIssuePlan[] => {
  const seen = new Map<string, NoteIssuePlan>();
  for (const u of uses) seen.set(u.plan.id, planOf(u.plan));
  return [...seen.values()].sort((a, b) => a.day.localeCompare(b.day) || a.recipeName.localeCompare(b.recipeName));
};

/** An ingredient the plans take that is not tracked in stock at the site: it cannot be counted against anything, so it is listed, not ordered. */
export interface NotCounted {
  ingredientId: string;
  name: string;
  vendorName: string | null;
  /** What the plans take in all, per unit as the recipes write it. */
  amounts: { qty: number; unit: string }[];
  plans: NoteIssuePlan[];
}

/** A recipe the site keeps ready-made whose stock does not cover the plans that take it (its ingredients are not added: it is made, not ordered). */
export interface PrepShort {
  ingredientId: string;
  name: string;
  unit: string;
  have: number;
  need: number;
  short: number;
  plans: NoteIssuePlan[];
}

export async function planNotes(
  scope: CompanyScope,
  opts: { siteId?: string | null; lookAheadDays?: number; now?: number } = {},
): Promise<{ notCounted: NotCounted[]; prepShort: PrepShort[] }> {
  const site = await siteOf(scope, opts.siteId);
  const production = await planUses(scope, site.id, {
    lookAheadDays: opts.lookAheadDays ?? (await getLookAheadDays(scope)),
    now: opts.now,
  });
  if (!production.uses.length) return { notCounted: [], prepShort: [] };
  const items = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.id", "stock_items.ingredient_id", "stock_items.unit", "ingredients.kind", "ingredients.name"])
    .where("stock_items.site_id", "=", site.id)
    .where("stock_items.archived_at", "is", null)
    .execute();
  const tracked = new Set(items.map((i) => i.ingredient_id));
  const byIngredient = new Map<string, PlanUse[]>();
  for (const u of production.uses) byIngredient.set(u.ingredientId, [...(byIngredient.get(u.ingredientId) ?? []), u]);

  const missing = [...byIngredient.keys()].filter((id) => !tracked.has(id));
  const names = missing.length
    ? await scope
        .selectFrom("ingredients")
        .leftJoin("vendors", "vendors.id", "ingredients.vendor_id")
        .select(["ingredients.id", "ingredients.name", "vendors.name as vendor_name"])
        .where("ingredients.id", "in", missing)
        .execute()
    : [];
  const notCounted: NotCounted[] = [];
  for (const id of missing) {
    const row = names.find((n) => n.id === id);
    if (!row) continue;
    const uses = byIngredient.get(id)!;
    const per = new Map<string, number>();
    for (const u of uses) for (const a of u.amounts) per.set(a.unit, (per.get(a.unit) ?? 0) + a.qty);
    notCounted.push({
      ingredientId: id,
      name: row.name,
      vendorName: row.vendor_name,
      amounts: [...per].map(([unit, qty]) => ({ qty: r4(qty), unit })),
      plans: sortedPlans(uses),
    });
  }
  notCounted.sort((a, b) => a.name.localeCompare(b.name));

  const preps = items.filter((i) => i.kind === "prep" && byIngredient.has(i.ingredient_id));
  const levels = preps.length
    ? await scope
        .selectFrom("stock_levels")
        .innerJoin("stock_locations", "stock_locations.id", "stock_levels.location_id")
        .select(["stock_levels.stock_item_id", "stock_levels.qty"])
        .where(
          "stock_levels.stock_item_id",
          "in",
          preps.map((p) => p.id),
        )
        .where("stock_locations.archived_at", "is", null)
        .execute()
    : [];
  const prepShort: PrepShort[] = [];
  for (const p of preps) {
    const uses = byIngredient.get(p.ingredient_id)!;
    let need = 0;
    let convertible = true;
    for (const u of uses) {
      const q = useInUnit(u, p.unit, production.nutrition(p.ingredient_id));
      if (q == null) convertible = false;
      else need += q;
    }
    if (!convertible || need <= 0) continue;
    const have = r4(levels.filter((l) => l.stock_item_id === p.id).reduce((t, l) => t + l.qty, 0));
    if (have >= need) continue;
    prepShort.push({
      ingredientId: p.ingredient_id,
      name: p.name,
      unit: p.unit,
      have,
      need: r4(need),
      short: r4(need - have),
      plans: sortedPlans(uses),
    });
  }
  prepShort.sort((a, b) => a.name.localeCompare(b.name));
  return { notCounted, prepShort };
}

/**
 * Whether open plans changed after `since`: made, changed or cancelled (giving one to a person does not count). Read from the change history,
 * so a business that trims it hears nothing about changes older than what it keeps, which is longer than any draft order lives.
 */
export async function plansChangedAfter(scope: CompanyScope, since: number): Promise<number[]> {
  const rows = await scope
    .selectFrom("changes")
    .select("at")
    .where("entity", "=", "production_plans")
    .where("at", ">", since)
    .where("label", "!=", "Task given for a plan")
    .execute();
  return rows.map((r) => r.at);
}
