import type { CompanyScope } from "@foodcost/db";
import { ingredientLineCost, ingredientRefs, recipeTotals, subRecipeCost, unitPrice, type Pack, type PriceBook } from "@foodcost/costing";
import { InputError } from "./errors.ts";
import { loadPriceBook } from "./pricebook.ts";

/**
 * Price history, price changes, price-rise alerts and cost trends, all read
 * from the change history (ADR 0005): nothing is stored twice. A series
 * starts at the value before its oldest recorded change, or today's price
 * when nothing was recorded. Ported from legacy/pricehist.js.
 */
const DAY = 86_400_000;
const ALERT_KEY = "prices.alertPercent";

interface Snap {
  priceCents: number | null;
  packQty: number | null;
  packUnit: string | null;
  vendorId: string | null;
}
export interface PricePoint extends Snap {
  /** null: the price before the oldest recorded change. */
  at: number | null;
  unitPrice: { cents: number; per: "kg" | "l" | "each" } | null;
  userId: string | null;
  /** app, import, undo, ...; "unrecorded" when the price changed without a history entry. */
  source: string | null;
}

type Row = { pack_price_cents?: number | null; pack_qty?: number | null; pack_unit?: string | null; vendor_id?: string | null };
const snap = (r: Row): Snap => ({
  priceCents: r.pack_price_cents ?? null,
  packQty: r.pack_qty ?? null,
  packUnit: r.pack_unit ?? null,
  vendorId: r.vendor_id ?? null,
});
const same = (a: Snap, b: Snap) =>
  a.priceCents === b.priceCents && a.packQty === b.packQty && a.packUnit === b.packUnit && a.vendorId === b.vendorId;
/** The pack of a moment. `weighs` is what the ingredient weighs today: a price changes over time, a spoon of flour doesn't. */
const packOf = (s: Snap, weighs?: Pack | null): Pack | null =>
  s.priceCents != null && s.packQty && s.packUnit
    ? {
        priceCents: s.priceCents,
        packQty: s.packQty,
        packUnit: s.packUnit,
        gramsPerMl: weighs?.gramsPerMl ?? null,
        gramsPerPiece: weighs?.gramsPerPiece ?? null,
      }
    : null;
const unitOf = (s: Snap) => {
  const p = packOf(s);
  return p ? unitPrice(p) : null;
};
const point = (s: Snap, at: number | null, userId: string | null, source: string | null): PricePoint => ({
  ...s,
  at,
  unitPrice: unitOf(s),
  userId,
  source,
});

type Changes = Map<string, { at: number; op: string; before: Row | null; after: Row | null; userId: string | null; source: string }[]>;
export async function loadChanges(scope: CompanyScope, ids?: string[]): Promise<Changes> {
  let q = scope
    .selectFrom("changes")
    .select(["entity_id", "op", "before", "after", "user_id", "source", "at"])
    .where("entity", "=", "ingredients");
  if (ids) {
    if (!ids.length) return new Map();
    q = q.where("entity_id", "in", ids);
  }
  const rows = await q.orderBy("seq").execute();
  const by: Changes = new Map();
  for (const r of rows) {
    const list = by.get(r.entity_id) ?? [];
    list.push({
      at: Number(r.at),
      op: r.op,
      before: r.before ? JSON.parse(r.before) : null,
      after: r.after ? JSON.parse(r.after) : null,
      userId: r.user_id,
      source: r.source,
    });
    by.set(r.entity_id, list);
  }
  return by;
}

export function pointsFor(changes: Changes, id: string, current: Row | null, now: number): PricePoint[] {
  const ev = changes.get(id) ?? [];
  const pts: PricePoint[] = [];
  const first = ev[0];
  if (first && first.op === "update" && first.before) pts.push(point(snap(first.before), null, null, null));
  for (const e of ev) {
    if (e.op === "delete" || !e.after) continue;
    // An update stores only the changed columns: carry the rest over.
    const s = snap({
      ...(pts.length
        ? {
            pack_price_cents: pts.at(-1)!.priceCents,
            pack_qty: pts.at(-1)!.packQty,
            pack_unit: pts.at(-1)!.packUnit,
            vendor_id: pts.at(-1)!.vendorId,
          }
        : {}),
      ...e.after,
    });
    const last = pts.at(-1);
    if (!last || !same(last, s)) pts.push(point(s, e.at, e.userId, e.source));
  }
  if (current) {
    const s = snap(current);
    const last = pts.at(-1);
    if (!last) pts.push(point(s, null, null, null));
    else if (!same(last, s)) pts.push(point(s, now, null, "unrecorded"));
  }
  return pts;
}

const stateAt = (pts: PricePoint[], t: number) => {
  let r = pts[0];
  for (const p of pts) {
    if (p.at === null || p.at <= t) r = p;
    else break;
  }
  return r;
};
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
function percentOf(from: Snap, to: Snap): number | null {
  const fu = unitOf(from);
  const tu = unitOf(to);
  if (fu && tu && fu.per === tu.per && fu.cents) return r4(((tu.cents - fu.cents) / fu.cents) * 100);
  return from.priceCents ? r4((((to.priceCents ?? 0) - from.priceCents) / from.priceCents) * 100) : null;
}

export async function priceHistory(scope: CompanyScope, ingredientId: string, now = Date.now()) {
  const ing = await scope.selectFrom("ingredients").selectAll().where("id", "=", ingredientId).executeTakeFirst();
  if (!ing) throw new InputError("That ingredient no longer exists.");
  return { ingredientId, name: ing.name, points: pointsFor(await loadChanges(scope, [ingredientId]), ingredientId, ing, now) };
}

export interface PriceChange {
  ingredientId: string;
  name: string;
  from: PricePoint;
  to: PricePoint;
  /** Change in price per kg / l / piece; null when the two can't be compared (no earlier price). */
  percent: number | null;
  firstChange: number;
  lastChange: number;
}

export async function priceChanges(
  scope: CompanyScope,
  opts: { days?: number; minPercent?: number | null; now?: number } = {},
): Promise<PriceChange[]> {
  const days = opts.days ?? 30;
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new InputError("Choose from 1 to 3650 days.", "days");
  const now = opts.now ?? Date.now();
  const cut = now - days * DAY;
  const ings = await scope.selectFrom("ingredients").selectAll().where("archived_at", "is", null).execute();
  const changes = await loadChanges(scope);
  const out: PriceChange[] = [];
  for (const ing of ings) {
    if (!(changes.get(ing.id) ?? []).some((e) => e.at >= cut)) continue;
    const pts = pointsFor(changes, ing.id, ing, now);
    if (pts.length < 2) continue;
    const before = pts.filter((p) => p.at === null || p.at < cut);
    const from = before.at(-1) ?? pts[0]!;
    const inWindow = pts.filter((p) => p.at !== null && p.at >= cut && p !== from);
    const to = pts.at(-1)!;
    if (!inWindow.length || same(from, to)) continue;
    out.push({
      ingredientId: ing.id,
      name: ing.name,
      from,
      to,
      percent: percentOf(from, to),
      firstChange: inWindow[0]!.at!,
      lastChange: inWindow.at(-1)!.at!,
    });
  }
  const filtered = opts.minPercent == null ? out : out.filter((x) => x.percent !== null && x.percent >= opts.minPercent!);
  return filtered.sort((a, b) => Math.abs(b.percent ?? 1e9) - Math.abs(a.percent ?? 1e9) || a.name.localeCompare(b.name));
}

export async function getAlertPercent(scope: CompanyScope): Promise<number> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", ALERT_KEY).executeTakeFirst();
  const n = row ? Number(row.value) : 10;
  return Number.isFinite(n) && n > 0 ? n : 10;
}

export async function setAlertPercent(scope: CompanyScope, percent: number, now = Date.now()): Promise<number> {
  const v = Number(percent);
  if (!Number.isFinite(v) || v <= 0 || v > 1000) throw new InputError("Enter a percentage above 0 and at most 1000.", "percent");
  await scope
    .insertInto("company_settings", { key: ALERT_KEY, value: String(v), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(v), updated_at: now }))
    .execute();
  return v;
}

/** Prices that rose by the alert percentage or more in the last 30 days, and the recipes and dishes they reach. */
export async function priceAlerts(scope: CompanyScope, now = Date.now()) {
  const thresholdPercent = await getAlertPercent(scope);
  const rises = (await priceChanges(scope, { days: 30, now })).filter((x) => x.percent !== null && x.percent >= thresholdPercent);
  const hit = new Map(rises.map((x) => [x.ingredientId, x]));
  const book = await loadPriceBook(scope);
  const defaults = new Map(
    (await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute()).map((g) => [
      g.id,
      g.default_ingredient_id,
    ]),
  );
  const resolve = (ref: string) => (defaults.has(ref) ? (defaults.get(ref) ?? null) : ref);
  const recipes: { id: string; name: string; ingredients: string[] }[] = [];
  for (const r of await scope.selectFrom("recipes").select(["id", "name"]).where("archived_at", "is", null).orderBy("name").execute()) {
    const rec = book.recipe(r.id);
    if (!rec) continue;
    const used = [
      ...new Set(
        ingredientRefs(book, rec)
          .map(resolve)
          .filter((id): id is string => !!id && hit.has(id)),
      ),
    ];
    if (used.length) recipes.push({ id: r.id, name: r.name, ingredients: used.map((id) => hit.get(id)!.name) });
  }
  const byRecipe = new Map(recipes.map((r) => [r.id, r]));
  const menuItems: { id: string; name: string; ingredients: string[] }[] = [];
  const items = await scope.selectFrom("menu_items").select(["id", "name"]).where("archived_at", "is", null).orderBy("name").execute();
  const comps = items.length
    ? await scope.selectFrom("menu_item_components").select(["menu_item_id", "recipe_id", "ingredient_id"]).execute()
    : [];
  for (const m of items) {
    const used = new Set<string>();
    for (const c of comps.filter((x) => x.menu_item_id === m.id)) {
      if (c.recipe_id) for (const n of byRecipe.get(c.recipe_id)?.ingredients ?? []) used.add(n);
      else if (c.ingredient_id && hit.has(c.ingredient_id)) used.add(hit.get(c.ingredient_id)!.name);
    }
    if (used.size) menuItems.push({ id: m.id, name: m.name, ingredients: [...used] });
  }
  return { thresholdPercent, windowDays: 30, ingredients: rises, recipes, menuItems };
}

/** A price book whose packs are the ones valid at time t, for the given ingredients. */
function bookAt(book: PriceBook, series: Map<string, PricePoint[]>, defaults: Map<string, string | null>, t: number): PriceBook {
  return {
    recipe: (id) => book.recipe(id),
    pack: (ref) => {
      const id = defaults.has(ref) ? defaults.get(ref) : ref;
      const pts = id ? series.get(id) : undefined;
      if (!pts?.length) return book.pack(ref);
      const s = stateAt(pts, t);
      return s ? packOf(s, book.pack(ref)) : book.pack(ref);
    },
  };
}

export interface TrendPoint {
  at: number;
  cents: number | null;
  incomplete: boolean;
}

async function trend(
  scope: CompanyScope,
  refs: string[],
  days: number,
  now: number,
  costAt: (b: PriceBook) => { cents: number | null; incomplete: boolean },
) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new InputError("Choose from 1 to 3650 days.", "days");
  const book = await loadPriceBook(scope);
  const defaults = new Map(
    (await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute()).map((g) => [
      g.id,
      g.default_ingredient_id,
    ]),
  );
  const ids = [...new Set(refs.map((r) => (defaults.has(r) ? defaults.get(r) : r)).filter((x): x is string => !!x))];
  const changes = await loadChanges(scope, ids);
  const current = ids.length ? await scope.selectFrom("ingredients").selectAll().where("id", "in", ids).execute() : [];
  const series = new Map(current.map((i) => [i.id, pointsFor(changes, i.id, i, now)]));
  const cut = now - days * DAY;
  const times = new Set([cut, now]);
  for (const id of ids) for (const e of changes.get(id) ?? []) if (e.at > cut && e.at < now) times.add(e.at);
  const all = [...times].sort((a, b) => a - b).map((t) => ({ at: t, ...costAt(bookAt(book, series, defaults, t)) }));
  const points = all.filter((p, i) => i === 0 || i === all.length - 1 || p.cents !== all[i - 1]!.cents);
  return { book, points, startBook: bookAt(book, series, defaults, cut) };
}

/** Cost per serving over time, and which lines moved it most. */
export async function recipeCostTrend(scope: CompanyScope, recipeId: string, opts: { days?: number; now?: number } = {}) {
  const r = await scope.selectFrom("recipes").select(["id", "name"]).where("id", "=", recipeId).executeTakeFirst();
  if (!r) throw new InputError("That recipe no longer exists.");
  const now = opts.now ?? Date.now();
  const days = opts.days ?? 180;
  const base = await loadPriceBook(scope);
  const rec = base.recipe(recipeId)!;
  const { points, startBook, book } = await trend(scope, ingredientRefs(base, rec), days, now, (b) => {
    const t = recipeTotals(b, rec);
    return { cents: t.perServingCents, incomplete: t.incompleteLines > 0 };
  });
  const movers: { name: string; changeCents: number }[] = [];
  for (const line of rec.lines) {
    const one = { ...rec, lines: [line] };
    const f = recipeTotals(startBook, one).perServingCents;
    const n = recipeTotals(book, one).perServingCents;
    if (f != null && n != null && Math.abs(n - f) > 1e-9)
      movers.push({ name: book.name(line.kind === "recipe" ? line.recipeId : line.ref), changeCents: n - f });
  }
  movers.sort((a, b) => Math.abs(b.changeCents) - Math.abs(a.changeCents));
  return { recipeId, name: r.name, days, points, movers: movers.slice(0, 5) };
}

/** Cost of one portion of a dish over time. */
export async function menuCostTrend(scope: CompanyScope, menuItemId: string, opts: { days?: number; now?: number } = {}) {
  const m = await scope.selectFrom("menu_items").select(["id", "name"]).where("id", "=", menuItemId).executeTakeFirst();
  if (!m) throw new InputError("That dish isn't on the menu any more.");
  const comps = await scope
    .selectFrom("menu_item_components")
    .selectAll()
    .where("menu_item_id", "=", menuItemId)
    .orderBy("position")
    .execute();
  const base = await loadPriceBook(scope);
  const refs = comps.flatMap((c) =>
    c.recipe_id ? (base.recipe(c.recipe_id) ? ingredientRefs(base, base.recipe(c.recipe_id)!) : []) : [c.ingredient_id!],
  );
  const { points } = await trend(scope, refs, opts.days ?? 180, opts.now ?? Date.now(), (b) => {
    let cents = 0;
    let incomplete = false;
    for (const c of comps) {
      const r = c.recipe_id
        ? subRecipeCost(b, { kind: "recipe", recipeId: c.recipe_id, servings: c.qty }, {}, [])
        : ingredientLineCost(b, { kind: "ingredient", ref: c.ingredient_id!, qty: c.qty, unit: c.unit });
      if (r.cents == null) incomplete = true;
      else {
        cents += r.cents;
        if ("incomplete" in r && r.incomplete) incomplete = true;
      }
    }
    return { cents, incomplete };
  });
  return { menuItemId, name: m.name, days: opts.days ?? 180, points };
}
