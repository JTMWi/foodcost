import { createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope, type SalesChannel } from "@foodcost/db";
import {
  convertQty,
  ingredientLineCost,
  isUnit,
  menuFigures,
  netFromGross,
  grossFromNet,
  subRecipeCost,
  type CostProblem,
  type MenuFigures,
} from "@foodcost/costing";
import { cleanDailyLimit, soldToday as soldTodayByDish } from "./daily-limit.ts";
import { cleanName, InputError, nameKey } from "./errors.ts";
import { getAllergenDisplay } from "./options.ts";
import { labelPart, loadPriceBook, partLine, partServings, SERVING } from "./pricebook.ts";
import { checkImages, MAX_PHOTOS } from "./images.ts";
import { dishLabels, lineGaps, type LabelView, type LineGaps } from "./labels.ts";

export const CHANNELS: readonly SalesChannel[] = ["dine_in", "takeaway", "delivery"];

/** Company-wide menu defaults: food cost target and VAT per channel. */
export interface MenuSettings {
  targetPercent: number;
  vat: Record<SalesChannel, number>;
}

const SETTINGS_KEY = "menu.defaults";

/** Starting VAT rates for a new company, by country. Belgium: food served 12%, taken away 6%. */
function countryVat(country: string): Record<SalesChannel, number> {
  if (country === "BE") return { dine_in: 12, takeaway: 6, delivery: 6 };
  if (country === "NL") return { dine_in: 9, takeaway: 9, delivery: 9 };
  return { dine_in: 0, takeaway: 0, delivery: 0 };
}

const percent = (v: unknown, field: string, what: string, { min = 0, max = 100, allowZero = true } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (!allowZero && n === 0))
    throw new InputError(`${what} is a percentage from ${allowZero ? min : ">" + min} to ${max}.`, field, {
      key: "{{what}} is a percentage from {{v1}} to {{max}}.",
      values: { what, v1: allowZero ? min : ">" + min, max },
    });
  return n;
};

export async function getMenuSettings(scope: CompanyScope, country: string): Promise<MenuSettings> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", SETTINGS_KEY).executeTakeFirst();
  const base: MenuSettings = { targetPercent: 30, vat: countryVat(country) };
  if (!row) return base;
  try {
    const saved = JSON.parse(row.value) as Partial<MenuSettings>;
    return { targetPercent: Number(saved.targetPercent) || base.targetPercent, vat: { ...base.vat, ...saved.vat } };
  } catch {
    return base;
  }
}

export async function setMenuSettings(scope: CompanyScope, input: MenuSettings, now = Date.now()): Promise<MenuSettings> {
  const clean: MenuSettings = {
    targetPercent: percent(input.targetPercent, "targetPercent", "The target", { min: 1, max: 99 }),
    vat: Object.fromEntries(CHANNELS.map((c) => [c, percent(input.vat?.[c], `vat.${c}`, "VAT")])) as Record<SalesChannel, number>,
  };
  const value = JSON.stringify(clean);
  await scope
    .insertInto("company_settings", { key: SETTINGS_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return clean;
}

/**
 * A part of a dish. A recipe: `qty` servings of it, or with a `unit` (a weight or a volume) that amount of what the
 * recipe makes. An ingredient: `qty` in `unit`.
 */
export type ComponentInput = { recipeId: string; qty: number; unit?: string | null } | { ingredientId: string; qty: number; unit: string };

export interface MenuItemInput {
  name: string;
  category?: string | null;
  stationId?: string | null;
  /** Null or left out: the company's default target. */
  targetPercent?: number | null;
  /** For a menu display (ADR 0029): left out, the saved value stays. */
  customerDescription?: string | null;
  /** How the dish is served, for the people who plate it. Left out on an update: it stays as it is. */
  servingInstructions?: string | null;
  /** Image ids that show how it is served, the main one first. Left out on an update: they stay as they are. */
  servingPhotos?: string[] | null;
  hidden?: boolean;
  soldOut?: boolean;
  /** How many can be sold in a business day; null: no limit. Left out on an update: it stays as it is. */
  dailyLimit?: number | null;
  /** Price as shown on the menu: VAT included when the company's prices include it. */
  prices: { channel: SalesChannel; priceCents: number; vatPercent: number }[];
  components: ComponentInput[];
}

async function cleanComponents(scope: CompanyScope, list: ComponentInput[]) {
  if (!Array.isArray(list)) throw new InputError("The components are missing.", "components");
  if (list.length > 100) throw new InputError("Keep it to 100 components or fewer.", "components");
  const out = [];
  for (const [i, c] of list.entries()) {
    const field = `components.${i}`;
    if (!(Number(c.qty) > 0 && Number(c.qty) < 1_000_000)) throw new InputError("Enter a quantity more than 0.", `${field}.qty`);
    if ("recipeId" in c) {
      const ok = await scope
        .selectFrom("recipes")
        .select(["id", "name", "yield_qty", "yield_unit"])
        .where("id", "=", c.recipeId)
        .executeTakeFirst();
      if (!ok) throw new InputError("That recipe no longer exists.", field);
      const unit = c.unit == null || c.unit === "" || c.unit === SERVING ? SERVING : c.unit;
      if (unit !== SERVING) {
        // An amount is a share of what the recipe makes, so the recipe must say how much that is, in a unit of the same kind.
        if (!isUnit(unit)) throw new InputError("Choose servings or a unit from the list.", `${field}.unit`);
        if (!(Number(ok.yield_qty) > 0) || !ok.yield_unit)
          throw new InputError(
            `${ok.name} doesn't say how much it makes. Add that to the recipe ("Makes"), or take servings of it.`,
            `${field}.unit`,
            {
              key: '{{name}} doesn\'t say how much it makes. Add that to the recipe ("Makes"), or take servings of it.',
              values: { name: ok.name },
            },
          );
        if (convertQty(1, unit, ok.yield_unit) == null)
          throw new InputError(`${ok.name} makes a quantity in ${ok.yield_unit}; choose a unit like that, or servings.`, `${field}.unit`, {
            key: "{{name}} makes a quantity in {{yield_unit}}; choose a unit like that, or servings.",
            values: { name: ok.name, yield_unit: ok.yield_unit },
          });
      }
      out.push({ position: i, recipe_id: c.recipeId, ingredient_id: null, qty: Number(c.qty), unit });
    } else {
      if (!isUnit(c.unit)) throw new InputError("Choose a unit from the list.", `${field}.unit`);
      const ok = await scope.selectFrom("ingredients").select(["id", "name", "kind"]).where("id", "=", c.ingredientId).executeTakeFirst();
      if (!ok) throw new InputError("That ingredient no longer exists.", field);
      if (ok.kind === "prep")
        throw new InputError(`${ok.name} is made here: add its recipe to the dish instead.`, field, {
          key: "{{name}} is made here: add its recipe to the dish instead.",
          values: { name: ok.name },
        });
      out.push({ position: i, recipe_id: null, ingredient_id: c.ingredientId, qty: Number(c.qty), unit: c.unit });
    }
  }
  return out;
}

function cleanPrices(list: MenuItemInput["prices"]) {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.map((p, i) => {
    if (!CHANNELS.includes(p.channel)) throw new InputError("Choose dine in, takeaway or delivery.", `prices.${i}.channel`);
    if (seen.has(p.channel)) throw new InputError("Each channel has one price.", `prices.${i}.channel`);
    seen.add(p.channel);
    const cents = Number(p.priceCents);
    if (!Number.isInteger(cents) || cents < 0 || cents > 100_000_000)
      throw new InputError("Enter a price like 14.50.", `prices.${i}.priceCents`);
    return { channel: p.channel, price_cents: cents, vat_percent: percent(p.vatPercent, `prices.${i}.vatPercent`, "VAT") };
  });
}

function readPhotos(json: string | null): string[] {
  try {
    return (JSON.parse(json ?? "[]") as unknown[]).filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

/** The longest text of how a dish is served. */
export const SERVING_WORDS_MAX = 2000;

async function cleanServingPhotos(scope: CompanyScope, photos: MenuItemInput["servingPhotos"]): Promise<string | null> {
  if (photos == null) return null;
  if (!Array.isArray(photos)) throw new InputError("Pictures must be a list.", "servingPhotos");
  if (photos.length > MAX_PHOTOS)
    throw new InputError(`A dish can have up to ${MAX_PHOTOS} pictures.`, "servingPhotos", {
      key: "A dish can have up to {{MAX_PHOTOS}} pictures.",
      values: { MAX_PHOTOS },
    });
  const ids = await checkImages(scope, photos, "servingPhotos");
  return ids.length ? JSON.stringify(ids) : null;
}

/** Creates or replaces a menu item with its prices and components in one recorded save. */
export async function saveMenuItem(scope: CompanyScope, ctx: ChangeContext, input: MenuItemInput, id?: string): Promise<string> {
  const name = cleanName(input.name);
  const key = nameKey(name);
  const clash = await scope.selectFrom("menu_items").select("id").where("name_key", "=", key).executeTakeFirst();
  if (clash && clash.id !== id) throw new InputError("There is already a menu item with that name.", "name");
  const category = input.category ? String(input.category).trim().slice(0, 60) || null : null;
  const target =
    input.targetPercent == null || (input.targetPercent as unknown) === ""
      ? null
      : percent(input.targetPercent, "targetPercent", "The target", { min: 1, max: 99 });
  let stationId: string | null = null;
  if (input.stationId) {
    const st = await scope.selectFrom("stations").select("id").where("id", "=", input.stationId).executeTakeFirst();
    if (!st) throw new InputError("That station no longer exists.", "stationId");
    stationId = st.id;
  }
  const prices = cleanPrices(input.prices);
  const components = await cleanComponents(scope, input.components);
  const now = ctx.now ?? Date.now();
  const label = `Menu item ${name}`;
  const itemId = id ?? crypto.randomUUID();
  const display = {
    ...(input.customerDescription === undefined
      ? {}
      : { customer_description: input.customerDescription ? String(input.customerDescription).trim().slice(0, 300) || null : null }),
    ...(input.hidden === undefined ? {} : { hidden_from_display: input.hidden ? 1 : 0 }),
    ...(input.soldOut === undefined ? {} : { sold_out: input.soldOut ? 1 : 0 }),
    ...(input.dailyLimit === undefined ? {} : { daily_limit: cleanDailyLimit(input.dailyLimit) }),
  };
  const serving = {
    ...(input.servingInstructions === undefined
      ? {}
      : {
          serving_instructions: input.servingInstructions
            ? String(input.servingInstructions).trim().slice(0, SERVING_WORDS_MAX) || null
            : null,
        }),
    ...(input.servingPhotos === undefined ? {} : { serving_photos: await cleanServingPhotos(scope, input.servingPhotos) }),
  };
  const fields = {
    name,
    name_key: key,
    category,
    station_id: stationId,
    target_food_cost_percent: target,
    updated_at: now,
    ...display,
    ...serving,
  };

  // Till details (ADR 0010) have no input here yet: a price or component that stays is updated in place, so they stay.
  const kept = { prices: new Set<string>(), parts: new Set<string>() };
  const partKey = (c: { position: number; recipe_id: string | null; ingredient_id: string | null }) =>
    `${c.position}|${c.recipe_id ?? ""}|${c.ingredient_id ?? ""}`;
  if (!id) {
    await createRow(
      scope,
      ctx,
      "menu_items",
      {
        id: itemId,
        customer_description: null,
        hidden_from_display: 0,
        sold_out: 0,
        daily_limit: null,
        course: null,
        plate_minutes: null,
        addons: null,
        serving_instructions: null,
        serving_photos: null,
        ...fields,
        product_code: null,
        menu_group_id: null,
        quantity_type: "piece",
        open_price: 0,
        kind: "dish",
        archived_at: null,
        created_at: now,
      },
      label,
    );
  } else {
    const exists = await scope.selectFrom("menu_items").select("id").where("id", "=", id).executeTakeFirst();
    if (!exists) throw new InputError("That menu item no longer exists.");
    const oldPrices = await scope.selectFrom("menu_item_prices").selectAll().where("menu_item_id", "=", id).execute();
    const oldParts = await scope.selectFrom("menu_item_components").selectAll().where("menu_item_id", "=", id).execute();
    await updateRow(scope, ctx, "menu_items", id, fields, label);
    // Only what changed is written (a save of the same prices writes nothing), and a row that stays keeps its id and
    // the till details on it. A price keeps its VAT code only while its VAT percent is the same.
    const priceHere = new Map(oldPrices.map((r) => [r.channel, r]));
    for (const p of prices) {
      const was = priceHere.get(p.channel);
      priceHere.delete(p.channel);
      if (!was) continue;
      await updateRow(
        scope,
        ctx,
        "menu_item_prices",
        was.id,
        { price_cents: p.price_cents, vat_percent: p.vat_percent, vat_code: was.vat_percent === p.vat_percent ? was.vat_code : null },
        label,
      );
    }
    for (const r of priceHere.values()) await deleteRow(scope, ctx, "menu_item_prices", r.id, label);
    const partHere = new Map(oldParts.map((r) => [partKey(r), r]));
    for (const c of components) {
      const was = partHere.get(partKey(c));
      partHere.delete(partKey(c));
      if (!was) continue;
      const { position: _p, recipe_id: _r, ingredient_id: _i, ...rest } = c;
      await updateRow(scope, ctx, "menu_item_components", was.id, rest as never, label);
    }
    for (const r of partHere.values()) await deleteRow(scope, ctx, "menu_item_components", r.id, label);
    kept.prices = new Set(oldPrices.map((r) => r.channel));
    kept.parts = new Set(oldParts.map((r) => partKey(r)));
  }
  for (const p of prices) {
    if (kept.prices.has(p.channel)) continue;
    await createRow(scope, ctx, "menu_item_prices", { id: crypto.randomUUID(), menu_item_id: itemId, ...p, vat_code: null }, label);
  }
  for (const c of components) {
    if (kept.parts.has(partKey(c))) continue;
    await createRow(
      scope,
      ctx,
      "menu_item_components",
      { id: crypto.randomUUID(), menu_item_id: itemId, ...c, price_share_cents: null },
      label,
    );
  }
  return itemId;
}

/** One tap on the menu item: a menu display shows it as sold out (or not). Recorded, so it can be undone. */
export async function setSoldOut(scope: CompanyScope, ctx: ChangeContext, id: string, soldOut: boolean): Promise<boolean> {
  const m = await scope
    .selectFrom("menu_items")
    .select(["name", "sold_out"])
    .where("id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!m) return false;
  if ((m.sold_out === 1) === soldOut) return true;
  await updateRow(scope, ctx, "menu_items", id, { sold_out: soldOut ? 1 : 0, updated_at: ctx.now ?? Date.now() }, `Menu item ${m.name}`);
  return true;
}

export async function deleteMenuItem(scope: CompanyScope, ctx: ChangeContext, id: string) {
  const m = await scope.selectFrom("menu_items").select("name").where("id", "=", id).executeTakeFirst();
  if (!m) return;
  const label = `Menu item ${m.name}`;
  for (const t of ["menu_item_prices", "menu_item_components"] as const) {
    const rows = await scope.selectFrom(t).select("id").where("menu_item_id", "=", id).execute();
    for (const r of rows) await deleteRow(scope, ctx, t, r.id, label);
  }
  await deleteRow(scope, ctx, "menu_items", id, label);
}

export interface ChannelFigures extends MenuFigures {
  channel: SalesChannel;
  priceCents: number;
  vatPercent: number;
  netCents: number;
  grossCents: number;
}

export interface MenuItemView {
  id: string;
  name: string;
  category: string | null;
  stationId: string | null;
  customerDescription: string | null;
  /** How the dish is served, for the people who plate it (never for guests). */
  servingInstructions: string | null;
  /** Image ids that show how it is served. */
  servingPhotos: string[];
  hidden: boolean;
  soldOut: boolean;
  /** How many can be sold in a business day; null: no limit. */
  dailyLimit: number | null;
  /** Sold in today's business day (all sites), only worked out for a dish that has a limit. */
  soldToday: number | null;
  /** True while the limit is reached: menu screens and tills show the dish as sold out until the next business day. */
  limitReached: boolean;
  /** The item's own target; null means its menu group's target, else the company default (`targetPercent`). */
  ownTargetPercent: number | null;
  targetPercent: number;
  components: {
    id: string;
    recipeId: string | null;
    ingredientId: string | null;
    name: string;
    /** A recipe part: servings when `unit` is "serving", else an amount of what the recipe makes in `unit`. */
    qty: number;
    unit: string;
    /** A recipe part taken by amount: how many servings that is (null when the recipe no longer says what it makes). */
    servings?: number | null;
    costCents?: number | null;
    problem?: CostProblem;
    incomplete?: boolean;
    /** What the part lacks: allergens nobody checked, nutrition left out of the numbers. Shown to every role. */
    gaps?: LineGaps;
  }[];
  /** Left out for roles that may not see prices. */
  prices?: { channel: SalesChannel; priceCents: number; vatPercent: number }[];
  /** Left out for roles that may not see costs. */
  cost?: { cents: number; incompleteComponents: number };
  channels?: ChannelFigures[];
  /** Per portion; for everyone. */
  labels: LabelView;
}

interface Ctx {
  pricesIncludeTax: boolean;
  settings: MenuSettings;
}

function channelFigures(
  costCents: number,
  target: number,
  p: { channel: SalesChannel; price_cents: number; vat_percent: number },
  c: Ctx,
): ChannelFigures {
  const netCents = c.pricesIncludeTax ? netFromGross(p.price_cents, p.vat_percent) : p.price_cents;
  const grossCents = c.pricesIncludeTax ? p.price_cents : grossFromNet(p.price_cents, p.vat_percent);
  return {
    channel: p.channel,
    priceCents: p.price_cents,
    vatPercent: p.vat_percent,
    netCents,
    grossCents,
    ...menuFigures({ costCents, netPriceCents: netCents, targetPercent: target, vatPercent: p.vat_percent }),
  };
}

async function costAll(scope: CompanyScope, ids: string[]) {
  const book = await loadPriceBook(scope);
  const rows = ids.length
    ? await scope.selectFrom("menu_item_components").selectAll().where("menu_item_id", "in", ids).orderBy("position").execute()
    : [];
  const per = new Map<
    string,
    { total: number; incomplete: number; lines: Map<string, { cents: number | null; problem?: CostProblem; incomplete?: boolean }> }
  >();
  for (const r of rows) {
    const line = partLine(r);
    const c = line.kind === "recipe" ? subRecipeCost(book, line, {}, []) : ingredientLineCost(book, line);
    const acc = per.get(r.menu_item_id) ?? { total: 0, incomplete: 0, lines: new Map() };
    if (c.cents != null) acc.total += c.cents;
    if (c.cents == null || ("incomplete" in c && c.incomplete)) acc.incomplete += 1;
    acc.lines.set(
      r.id,
      c.cents == null
        ? { cents: null, problem: c.problem }
        : { cents: c.cents, ...("incomplete" in c && c.incomplete ? { incomplete: true } : {}) },
    );
    per.set(r.menu_item_id, acc);
  }
  return { rows, per };
}

export async function getMenuItem(
  scope: CompanyScope,
  id: string,
  opts: { withCosts: boolean; withPrices: boolean; pricesIncludeTax: boolean; settings: MenuSettings; siteId?: string | null },
): Promise<MenuItemView | null> {
  const m = await scope.selectFrom("menu_items").selectAll().where("id", "=", id).executeTakeFirst();
  if (!m) return null;
  const comps = await scope.selectFrom("menu_item_components").selectAll().where("menu_item_id", "=", id).orderBy("position").execute();
  const book = await loadPriceBook(scope);
  const names = new Map<string, string>();
  for (const t of ["recipes", "ingredients"] as const) {
    const ids = comps.map((c) => (t === "recipes" ? c.recipe_id : c.ingredient_id)).filter((x): x is string => !!x);
    if (ids.length)
      for (const r of await scope.selectFrom(t).select(["id", "name"]).where("id", "in", ids).execute()) names.set(r.id, r.name);
  }
  const groupTarget = m.menu_group_id
    ? ((await scope.selectFrom("menu_groups").select("target_food_cost_percent").where("id", "=", m.menu_group_id).executeTakeFirst())
        ?.target_food_cost_percent ?? null)
    : null;
  const target = m.target_food_cost_percent ?? groupTarget ?? opts.settings.targetPercent;
  const soldToday = m.daily_limit == null ? null : ((await soldTodayByDish(scope, { siteId: opts.siteId })).get(m.id) ?? 0);
  const view: MenuItemView = {
    id: m.id,
    name: m.name,
    category: m.category,
    stationId: m.station_id,
    customerDescription: m.customer_description,
    servingInstructions: m.serving_instructions,
    servingPhotos: readPhotos(m.serving_photos),
    hidden: m.hidden_from_display === 1,
    soldOut: m.sold_out === 1,
    dailyLimit: m.daily_limit,
    soldToday,
    limitReached: m.daily_limit != null && (soldToday ?? 0) >= m.daily_limit,
    ownTargetPercent: m.target_food_cost_percent,
    targetPercent: target,
    components: comps.map((c) => ({
      id: c.id,
      recipeId: c.recipe_id,
      ingredientId: c.ingredient_id,
      name: names.get((c.recipe_id ?? c.ingredient_id)!) ?? "",
      qty: c.qty,
      unit: c.unit,
      ...(c.recipe_id && c.unit !== SERVING ? { servings: partServings(book, c).servings } : {}),
    })),
    labels: dishLabels(
      book,
      comps.map((c) => labelPart(book, c)),
      { detail: await getAllergenDisplay(scope) },
    ),
  };
  // What each part lacks (never a price): the marks of the folded list of what is on the plate.
  view.components.forEach((vc) => {
    vc.gaps = lineGaps(book, view.labels.incomplete, vc.recipeId ? { recipeId: vc.recipeId } : { ref: vc.ingredientId ?? "" });
  });
  const prices = await scope.selectFrom("menu_item_prices").selectAll().where("menu_item_id", "=", id).execute();
  prices.sort((a, b) => CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel));
  if (opts.withPrices) view.prices = prices.map((p) => ({ channel: p.channel, priceCents: p.price_cents, vatPercent: p.vat_percent }));
  if (!opts.withCosts) return view;
  const { per } = await costAll(scope, [id]);
  const acc = per.get(id) ?? { total: 0, incomplete: 0, lines: new Map() };
  view.cost = { cents: acc.total, incompleteComponents: acc.incomplete };
  view.components.forEach((vc) => {
    const l = acc.lines.get(vc.id);
    vc.costCents = l?.cents ?? null;
    if (l?.problem) vc.problem = l.problem;
    if (l?.incomplete) vc.incomplete = true;
  });
  view.channels = prices.map((p) => channelFigures(acc.total, target, p, opts));
  return view;
}

export interface MenuListItem {
  id: string;
  name: string;
  category: string | null;
  targetPercent: number;
  /** Left out for roles that may not see costs. */
  costCents?: number;
  incompleteComponents?: number;
  /** The first channel with a price (dine in when there is one). */
  main?: ChannelFigures | null;
}

export async function listMenuItems(
  scope: CompanyScope,
  opts: { withCosts: boolean; pricesIncludeTax: boolean; settings: MenuSettings },
): Promise<MenuListItem[]> {
  const items = await scope
    .selectFrom("menu_items")
    .select(["id", "name", "category", "target_food_cost_percent", "menu_group_id"])
    .where("archived_at", "is", null)
    .orderBy("name_key")
    .execute();
  // A dish's own target, else its menu group's, else the company's.
  const groupTargets = new Map(
    (await scope.selectFrom("menu_groups").select(["id", "target_food_cost_percent"]).execute()).map((g) => [
      g.id,
      g.target_food_cost_percent,
    ]),
  );
  const base = items.map((m) => ({
    id: m.id,
    name: m.name,
    category: m.category,
    targetPercent:
      m.target_food_cost_percent ?? (m.menu_group_id ? groupTargets.get(m.menu_group_id) : null) ?? opts.settings.targetPercent,
  }));
  if (!opts.withCosts) return base;
  const ids = items.map((m) => m.id);
  const { per } = await costAll(scope, ids);
  const prices = ids.length ? await scope.selectFrom("menu_item_prices").selectAll().where("menu_item_id", "in", ids).execute() : [];
  return base.map((m) => {
    const acc = per.get(m.id) ?? { total: 0, incomplete: 0 };
    const mine = prices.filter((p) => p.menu_item_id === m.id).sort((a, b) => CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel));
    return {
      ...m,
      costCents: acc.total,
      incompleteComponents: acc.incomplete,
      main: mine[0] ? channelFigures(acc.total, m.targetPercent, mine[0], opts) : null,
    };
  });
}
