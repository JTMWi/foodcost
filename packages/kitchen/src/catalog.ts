import { createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope, type IngredientKind } from "@foodcost/db";
import { cleanAllergenInfo, cleanNutrition, isUnit, type AllergenInfo, type Nutrition } from "@foodcost/costing";
import { cleanName, InputError, nameKey } from "./errors.ts";
import { getAllergenDisplay } from "./options.ts";

/** Vendors, ingredient groups and ingredients (the price list). Every write is recorded in history. */

export interface PackInput {
  priceCents: number | null;
  qty: number | null;
  unit: string | null;
}

export interface IngredientInput {
  name: string;
  category?: string | null;
  groupId?: string | null;
  vendorId?: string | null;
  sku?: string | null;
  pack?: PackInput;
  /** null: not checked yet (never shown as free of allergens). */
  allergens?: AllergenInfo | null;
  /** Where the allergen list came from, e.g. "typed by hand" or "Open Food Facts 3017620422003" (ADR 0028). Kept only when the list changes. */
  allergenSource?: string | null;
  /** true: a person looked at the re-check mark and kept the list as it is (ADR 0028). A changed list clears it too. */
  allergenRecheckDone?: boolean;
  /** Per 100 g; null: none entered. */
  nutrition?: Nutrition | null;
  /** How many days it keeps; optional, only used to suggest what to add to an order. */
  shelfLifeDays?: number | null;
  /** The usual yield in percent (1 to 100); a recipe line without a yield of its own uses it. Null: not said. */
  yieldPercent?: number | null;
  /** "supply": bought and counted, never in a recipe (cleaning products, packaging). Default "food". */
  kind?: IngredientKind;
}

function cleanKind(v: unknown): IngredientKind {
  if (v == null || v === "food") return "food";
  if (v === "supply") return "supply";
  throw new InputError("Choose food or supply.", "kind");
}

/** Allergen and nutrition columns from what a person entered; only the keys that were sent. */
export function labelColumns(input: { allergens?: unknown; nutrition?: unknown }) {
  const out: { allergens?: string | null; may_contain?: string | null; diet?: string | null; nutrition?: string | null } = {};
  if (input.allergens !== undefined) {
    const a = cleanAllergenInfo(input.allergens);
    if ("error" in a) throw new InputError(a.error, a.field);
    out.allergens = a.info ? JSON.stringify(a.info.contains) : null;
    out.may_contain = a.info ? JSON.stringify(a.info.mayContain) : null;
    out.diet = a.info ? JSON.stringify(a.info.diet) : null;
  }
  if (input.nutrition !== undefined) {
    const n = cleanNutrition(input.nutrition);
    if ("error" in n) throw new InputError(n.error, n.field);
    out.nutrition = n.nutrition ? JSON.stringify(n.nutrition) : null;
  }
  return out;
}

/** Who and when, for a list that was just saved or changed (ADR 0028); all empty when the list is cleared. */
function stamp(ctx: ChangeContext, cols: { allergens?: string | null }, source: unknown) {
  if (cols.allergens == null)
    return {
      allergens_by: null,
      allergens_at: null,
      allergens_source: null,
      allergens_recheck_at: null,
      allergens_proposed_by: null,
      allergens_proposed_at: null,
    };
  return {
    allergens_by: ctx.userId,
    allergens_at: ctx.now ?? Date.now(),
    allergens_source: optionalText(source, 120) ?? "typed by hand",
    allergens_recheck_at: null,
    // A saved list answers any note that someone proposed "contains none".
    allergens_proposed_by: null,
    allergens_proposed_at: null,
  };
}

/**
 * "Contains no allergens" is a person's confirmation (ADR 0028): while the allergen display is on, a role without the
 * `allergen confirm` switch may list what an ingredient contains, but not say it contains nothing.
 */
async function refuseUnconfirmedNone(scope: CompanyScope, cols: { allergens?: string | null }, opts: { mayConfirm?: boolean }) {
  if (opts.mayConfirm !== false || cols.allergens == null || cols.allergens !== "[]") return;
  if (!(await getAllergenDisplay(scope))) return;
  throw new InputError(
    "Only someone who can confirm allergens can say an ingredient contains none. Ask a manager to check the label.",
    "allergens",
  );
}

/** The stored columns back as allergen info; null when never checked. */
export function allergenInfoOf(r: { allergens: string | null; may_contain: string | null; diet: string | null }): AllergenInfo | null {
  if (r.allergens == null) return null;
  return {
    contains: JSON.parse(r.allergens),
    mayContain: r.may_contain ? JSON.parse(r.may_contain) : [],
    diet: r.diet ? JSON.parse(r.diet) : [],
  };
}

function cleanPack(p: PackInput | undefined) {
  if (!p) return { pack_price_cents: null, pack_qty: null, pack_unit: null };
  const price = p.priceCents;
  if (price != null && (!Number.isInteger(price) || price < 0 || price > 100_000_000))
    throw new InputError("Enter a price of 0 or more.", "pack.priceCents");
  if (p.qty != null && !(p.qty > 0 && p.qty < 1_000_000)) throw new InputError("Enter how much is in the pack, more than 0.", "pack.qty");
  if (p.unit != null && !isUnit(p.unit)) throw new InputError("Choose a unit from the list.", "pack.unit");
  return { pack_price_cents: price, pack_qty: p.qty, pack_unit: p.unit };
}

const optionalText = (v: unknown, max = 120) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s.slice(0, max) : null;
};

/** An address for orders: one plain address, no name, no list, no line breaks (it goes into a mail header). */
export function cleanOrderEmail(v: unknown): string | null {
  const s = v == null ? "" : String(v).trim();
  if (!s) return null;
  if (s.length > 200 || !/^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/.test(s))
    throw new InputError("Type one email address, for example orders@supplier.com, or leave it empty.", "orderEmail");
  return s;
}

/** Group and ingredient names share one namespace, so a recipe line naming either is never ambiguous. */
async function assertNameFree(scope: CompanyScope, name: string, except?: string) {
  const key = nameKey(name);
  const a = await scope.selectFrom("ingredients").select(["id", "archived_at"]).where("name_key", "=", key).executeTakeFirst();
  const b = await scope.selectFrom("ingredient_groups").select("id").where("name_key", "=", key).executeTakeFirst();
  if (a && a.id !== except && a.archived_at != null) {
    throw new InputError(
      `An ingredient called "${name}" was removed from the price list earlier. Undo that under Changes, on the last tab of the app, or choose another name.`,
      "name",
      {
        key: 'An ingredient called "{{name}}" was removed from the price list earlier. Undo that under Changes, on the last tab of the app, or choose another name.',
        values: { name },
      },
    );
  }
  const taken = [a?.id, b?.id].filter((id) => id && id !== except);
  if (taken.length)
    throw new InputError(`There is already an ingredient or group called "${name}".`, "name", {
      key: 'There is already an ingredient or group called "{{name}}".',
      values: { name },
    });
}

async function assertBelongs(scope: CompanyScope, table: "vendors" | "ingredient_groups", id: string | null | undefined, field: string) {
  if (!id) return;
  const row = await scope.selectFrom(table).select("id").where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That choice no longer exists. Reload and try again.", field);
}

/** Days from order to delivery: empty means the supplier did not say; otherwise a whole number from 0 to 60. */
export const LEAD_TIME_MAX = 60;
function cleanLeadTime(v: number | null | undefined): number | null {
  if (v == null) return null;
  if (!Number.isInteger(v) || v < 0 || v > LEAD_TIME_MAX) {
    throw new InputError(`Days to deliver is a whole number from 0 to ${LEAD_TIME_MAX}, or empty.`, "leadTimeDays", {
      key: "Days to deliver is a whole number from 0 to {{LEAD_TIME_MAX}}, or empty.",
      values: { LEAD_TIME_MAX },
    });
  }
  return v;
}

/** A supplier's delivery conditions (supplier statistics, phase 3). Every one is optional; null is "not said". */
export interface VendorConditions {
  /** The smallest order the supplier takes, in cents. */
  minOrderCents: number | null;
  /** What a delivery costs, in cents. */
  deliveryCostCents: number | null;
  /** From this order amount delivery is free, in cents. */
  freeDeliveryCents: number | null;
  /** The weekdays the supplier delivers, Monday first. */
  deliveryDays: Weekday[];
  /** By when to order, in the supplier's words. */
  orderDeadline: string | null;
  /** The order must be in this many days before the delivery day; 0 is the delivery day itself. */
  orderDaysBefore: number | null;
  /** Until what time on that day, as "HH:MM" on the business's clock; empty means the whole day. */
  orderByTime: string | null;
  /** Days to pay an invoice. */
  paymentDays: number | null;
}
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
const AMOUNT_MAX = 100_000_000; // a million euro, in cents

function cleanAmount(v: unknown, field: keyof VendorConditions, what: string): number | null {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > AMOUNT_MAX) {
    throw new InputError(`${what} is an amount of 0 or more, or empty.`, field, {
      key: "{{what}} is an amount of 0 or more, or empty.",
      values: { what },
    });
  }
  return v;
}
function cleanDays(v: unknown): string | null {
  if (v == null) return null;
  if (!Array.isArray(v) || v.some((d) => !WEEKDAYS.includes(d)))
    throw new InputError("Choose the delivery days from the list.", "deliveryDays");
  return WEEKDAYS.filter((d) => v.includes(d)).join(",") || null;
}
function cleanPaymentDays(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 365) {
    throw new InputError("Days to pay is a whole number from 0 to 365, or empty.", "paymentDays");
  }
  return v;
}
function cleanDaysBefore(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 14) {
    throw new InputError("Days before delivery is a whole number from 0 to 14, or empty.", "orderDaysBefore");
  }
  return v;
}
function cleanByTime(v: unknown): number | null {
  if (v == null || v === "") return null;
  const m = typeof v === "string" ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v.trim()) : null;
  if (!m) throw new InputError("Type the time as hours and minutes, for example 14:00, or leave it empty.", "orderByTime");
  return Number(m[1]) * 60 + Number(m[2]);
}
const pad2 = (n: number) => String(n).padStart(2, "0");
/** The condition columns for the fields that were sent; a field left out is left as it is. */
function conditionColumns(input: Partial<VendorConditions>) {
  const out: {
    min_order_cents?: number | null;
    delivery_cost_cents?: number | null;
    free_delivery_cents?: number | null;
    delivery_days?: string | null;
    order_deadline?: string | null;
    order_days_before?: number | null;
    order_by_minute?: number | null;
    payment_days?: number | null;
  } = {};
  if (input.minOrderCents !== undefined) out.min_order_cents = cleanAmount(input.minOrderCents, "minOrderCents", "The minimum order");
  if (input.deliveryCostCents !== undefined) {
    out.delivery_cost_cents = cleanAmount(input.deliveryCostCents, "deliveryCostCents", "The delivery cost");
  }
  if (input.freeDeliveryCents !== undefined) {
    out.free_delivery_cents = cleanAmount(input.freeDeliveryCents, "freeDeliveryCents", "Free delivery from");
  }
  if (input.deliveryDays !== undefined) out.delivery_days = cleanDays(input.deliveryDays);
  if (input.orderDeadline !== undefined) out.order_deadline = optionalText(input.orderDeadline, 120);
  if (input.orderDaysBefore !== undefined) out.order_days_before = cleanDaysBefore(input.orderDaysBefore);
  if (input.orderByTime !== undefined) out.order_by_minute = cleanByTime(input.orderByTime);
  if (input.paymentDays !== undefined) out.payment_days = cleanPaymentDays(input.paymentDays);
  return out;
}
export function conditionsOf(v: {
  min_order_cents: number | null;
  delivery_cost_cents: number | null;
  free_delivery_cents: number | null;
  delivery_days: string | null;
  order_deadline: string | null;
  order_days_before: number | null;
  order_by_minute: number | null;
  payment_days: number | null;
}): VendorConditions {
  const days = (v.delivery_days ?? "").split(",");
  return {
    minOrderCents: v.min_order_cents,
    deliveryCostCents: v.delivery_cost_cents,
    freeDeliveryCents: v.free_delivery_cents,
    deliveryDays: WEEKDAYS.filter((d) => days.includes(d)),
    orderDeadline: v.order_deadline,
    orderDaysBefore: v.order_days_before,
    orderByTime: v.order_by_minute == null ? null : `${pad2(Math.floor(v.order_by_minute / 60))}:${pad2(v.order_by_minute % 60)}`,
    paymentDays: v.payment_days,
  };
}

export async function createVendor(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: {
    name: string;
    contact?: string | null;
    orderEmail?: string | null;
    notes?: string | null;
    leadTimeDays?: number | null;
  } & Partial<VendorConditions>,
) {
  const id = crypto.randomUUID();
  const name = cleanName(input.name);
  await createRow(
    scope,
    ctx,
    "vendors",
    {
      id,
      name,
      contact: optionalText(input.contact, 500),
      order_email: cleanOrderEmail(input.orderEmail),
      notes: optionalText(input.notes, 2000),
      lead_time_days: cleanLeadTime(input.leadTimeDays),
      min_order_cents: null,
      delivery_cost_cents: null,
      free_delivery_cents: null,
      delivery_days: null,
      order_deadline: null,
      order_days_before: null,
      order_by_minute: null,
      payment_days: null,
      ...conditionColumns(input),
      archived_at: null,
      created_at: ctx.now ?? Date.now(),
    },
    `Vendor ${name}`,
  );
  return id;
}

export async function updateVendor(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: {
    name?: string;
    contact?: string | null;
    orderEmail?: string | null;
    notes?: string | null;
    leadTimeDays?: number | null;
    archived?: boolean;
  } & Partial<VendorConditions>,
) {
  const v = await scope.selectFrom("vendors").select(["name", "archived_at"]).where("id", "=", id).executeTakeFirst();
  if (!v) throw new InputError("That vendor no longer exists.");
  const patch: {
    name?: string;
    contact?: string | null;
    order_email?: string | null;
    notes?: string | null;
    lead_time_days?: number | null;
    archived_at?: number | null;
  } & ReturnType<typeof conditionColumns> = conditionColumns(input);
  if (input.name !== undefined) patch.name = cleanName(input.name);
  if (input.contact !== undefined) patch.contact = optionalText(input.contact, 500);
  if (input.orderEmail !== undefined) patch.order_email = cleanOrderEmail(input.orderEmail);
  if (input.notes !== undefined) patch.notes = optionalText(input.notes, 2000);
  if (input.leadTimeDays !== undefined) patch.lead_time_days = cleanLeadTime(input.leadTimeDays);
  if (input.archived !== undefined) patch.archived_at = input.archived ? (v.archived_at ?? ctx.now ?? Date.now()) : null;
  return updateRow(scope, ctx, "vendors", id, patch, `Vendor ${patch.name ?? v.name}`);
}

export interface VendorListItem {
  id: string;
  name: string;
  contact: string | null;
  /** Where orders are mailed; null = none typed. */
  orderEmail: string | null;
  notes: string | null;
  leadTimeDays: number | null;
  conditions: VendorConditions;
  archived: boolean;
  ingredients: number;
  withoutPrice: number;
}

/** Vendors with how many ingredients come from each and how many of those still lack a price. */
export async function listVendors(scope: CompanyScope, opts: { includeArchived?: boolean } = {}): Promise<VendorListItem[]> {
  let q = scope.selectFrom("vendors").selectAll().orderBy("name");
  if (!opts.includeArchived) q = q.where("archived_at", "is", null);
  const vendors = await q.execute();
  const ings = await scope
    .selectFrom("ingredients")
    .select(["vendor_id", "pack_price_cents"])
    .where("archived_at", "is", null)
    .where("vendor_id", "is not", null)
    .execute();
  return vendors.map((v) => {
    const mine = ings.filter((i) => i.vendor_id === v.id);
    return {
      id: v.id,
      name: v.name,
      contact: v.contact,
      orderEmail: v.order_email,
      notes: v.notes,
      leadTimeDays: v.lead_time_days,
      conditions: conditionsOf(v),
      archived: v.archived_at != null,
      ingredients: mine.length,
      withoutPrice: mine.filter((i) => i.pack_price_cents == null).length,
    };
  });
}

export async function createGroup(scope: CompanyScope, ctx: ChangeContext, input: { name: string; defaultIngredientId?: string | null }) {
  const name = cleanName(input.name);
  await assertNameFree(scope, name);
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "ingredient_groups",
    {
      id,
      name,
      name_key: nameKey(name),
      default_ingredient_id: input.defaultIngredientId ?? null,
      created_at: ctx.now ?? Date.now(),
    },
    `Group ${name}`,
  );
  return id;
}

export async function setGroupDefault(scope: CompanyScope, ctx: ChangeContext, groupId: string, ingredientId: string | null) {
  if (ingredientId) {
    const ing = await scope.selectFrom("ingredients").select(["id", "group_id"]).where("id", "=", ingredientId).executeTakeFirst();
    if (!ing || ing.group_id !== groupId) throw new InputError("Pick an ingredient that belongs to this group.", "defaultIngredientId");
  }
  const g = await scope.selectFrom("ingredient_groups").select("name").where("id", "=", groupId).executeTakeFirst();
  if (!g) throw new InputError("That group no longer exists.");
  await updateRow(scope, ctx, "ingredient_groups", groupId, { default_ingredient_id: ingredientId }, `Group ${g.name}`);
}

export interface GroupListItem {
  id: string;
  name: string;
  defaultIngredientId: string | null;
  ingredients: { id: string; name: string }[];
}

/** The groups of ingredients that replace each other (the same product from two suppliers), each with its ingredients. */
export async function listGroups(scope: CompanyScope): Promise<GroupListItem[]> {
  const groups = await scope.selectFrom("ingredient_groups").select(["id", "name", "default_ingredient_id"]).orderBy("name_key").execute();
  const members = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "group_id"])
    .where("group_id", "is not", null)
    .where("archived_at", "is", null)
    .orderBy("name_key")
    .execute();
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    defaultIngredientId: g.default_ingredient_id,
    ingredients: members.filter((m) => m.group_id === g.id).map((m) => ({ id: m.id, name: m.name })),
  }));
}

/**
 * Says that two or more ingredients are the same product (supplier statistics, phase 2): a new group with these ingredients
 * in it, the first one being the one recipes use. One undoable save. An ingredient is in one group at most, so one that
 * already is in a group is refused rather than moved without a word.
 */
export async function groupTogether(scope: CompanyScope, ctx: ChangeContext, input: { name: string; ingredientIds: string[] }) {
  const ids = [...new Set((input.ingredientIds ?? []).filter(Boolean))];
  if (ids.length < 2) throw new InputError("Pick two different ingredients.", "ingredientIds");
  if (ids.length > 20) throw new InputError("A group takes 20 ingredients at most.", "ingredientIds");
  const rows = await scope.selectFrom("ingredients").select(["id", "name", "group_id", "kind"]).where("id", "in", ids).execute();
  for (const id of ids) {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new InputError("One of these ingredients no longer exists.", "ingredientIds");
    if (row.kind === "prep")
      throw new InputError(`${row.name} is made here, so it has no supplier to compare.`, "ingredientIds", {
        key: "{{name}} is made here, so it has no supplier to compare.",
        values: { name: row.name },
      });
    if (row.group_id)
      throw new InputError(`${row.name} is already in a group. Change that on the ingredient itself.`, "ingredientIds", {
        key: "{{name}} is already in a group. Change that on the ingredient itself.",
        values: { name: row.name },
      });
  }
  const groupId = await createGroup(scope, ctx, { name: input.name });
  for (const id of ids) await updateIngredient(scope, ctx, id, { groupId });
  await setGroupDefault(scope, ctx, groupId, ids[0]!);
  return groupId;
}

function cleanYieldPercent(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !(v > 0 && v <= 100)) throw new InputError("Yield is a percentage from 1 to 100, or empty.", "yieldPercent");
  return v;
}

function cleanShelfLife(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 3650) {
    throw new InputError("How long it keeps is a whole number of days from 1 to 3650, or empty.", "shelfLifeDays");
  }
  return v;
}

export async function createIngredient(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: IngredientInput,
  opts: { mayConfirm?: boolean } = {},
) {
  const name = cleanName(input.name);
  await assertNameFree(scope, name);
  await assertBelongs(scope, "ingredient_groups", input.groupId, "groupId");
  await assertBelongs(scope, "vendors", input.vendorId, "vendorId");
  const cols = labelColumns(input);
  await refuseUnconfirmedNone(scope, cols, opts);
  const labels = {
    allergens: null,
    may_contain: null,
    diet: null,
    nutrition: null,
    allergens_by: null,
    allergens_at: null,
    allergens_source: null,
    allergens_recheck_at: null,
    allergens_proposed_by: null,
    allergens_proposed_at: null,
    ...cols,
    ...(cols.allergens != null ? stamp(ctx, cols, input.allergenSource) : {}),
  };
  const id = crypto.randomUUID();
  const now = ctx.now ?? Date.now();
  await createRow(
    scope,
    ctx,
    "ingredients",
    {
      id,
      name,
      name_key: nameKey(name),
      category: optionalText(input.category),
      group_id: input.groupId || null,
      vendor_id: input.vendorId || null,
      sku: optionalText(input.sku, 60),
      ...cleanPack(input.pack),
      ...labels,
      shelf_life_days: cleanShelfLife(input.shelfLifeDays),
      yield_percent: cleanYieldPercent(input.yieldPercent),
      kind: cleanKind(input.kind),
      archived_at: null,
      created_at: now,
      updated_at: now,
    },
    `Ingredient ${name}`,
  );
  return id;
}

export async function updateIngredient(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: Partial<IngredientInput>,
  opts: { mayConfirm?: boolean } = {},
) {
  const current = await scope
    .selectFrom("ingredients")
    .select(["name", "kind", "allergens", "may_contain", "diet"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!current) throw new InputError("That ingredient no longer exists.");
  if (current.kind === "prep") throw new InputError("This is made here and follows its recipe: change the recipe instead.");
  const patch: Record<string, unknown> = { updated_at: ctx.now ?? Date.now() };
  if (input.name !== undefined) {
    const name = cleanName(input.name);
    await assertNameFree(scope, name, id);
    Object.assign(patch, { name, name_key: nameKey(name) });
  }
  if (input.category !== undefined) patch.category = optionalText(input.category);
  if (input.sku !== undefined) patch.sku = optionalText(input.sku, 60);
  if (input.groupId !== undefined) {
    await assertBelongs(scope, "ingredient_groups", input.groupId, "groupId");
    patch.group_id = input.groupId || null;
  }
  if (input.vendorId !== undefined) {
    await assertBelongs(scope, "vendors", input.vendorId, "vendorId");
    patch.vendor_id = input.vendorId || null;
  }
  if (input.pack !== undefined) Object.assign(patch, cleanPack(input.pack));
  if (input.shelfLifeDays !== undefined) patch.shelf_life_days = cleanShelfLife(input.shelfLifeDays);
  if (input.yieldPercent !== undefined) patch.yield_percent = cleanYieldPercent(input.yieldPercent);
  if (input.kind !== undefined) {
    patch.kind = cleanKind(input.kind);
    if (patch.kind === "supply") {
      const used = await scope.selectFrom("recipe_lines").select("recipe_id").where("ingredient_id", "=", id).executeTakeFirst();
      if (used)
        throw new InputError("A recipe still uses this ingredient, so it can't be a supply. Remove it from those recipes first.", "kind");
    }
  }
  const cols = labelColumns(input);
  Object.assign(patch, cols);
  if (input.allergenRecheckDone === true) patch.allergens_recheck_at = null;
  // Saving the form again without touching the list is not a new check: only a changed list is stamped.
  const same = (a: string | null | undefined, b: string | null) => (a ?? null) === (b ?? null);
  if (
    cols.allergens !== undefined &&
    !(same(cols.allergens, current.allergens) && same(cols.may_contain, current.may_contain) && same(cols.diet, current.diet))
  ) {
    await refuseUnconfirmedNone(scope, cols, opts);
    Object.assign(patch, stamp(ctx, cols, input.allergenSource));
  }
  return updateRow(scope, ctx, "ingredients", id, patch, `Ingredient ${String(patch.name ?? current.name)}`);
}

/** Refuses while a recipe still uses the ingredient, so no recipe silently loses a line. */
/**
 * Takes an ingredient off the price list. Refused while a recipe or dish uses it. When stock,
 * barcodes, other pack sizes, invoices or orders name it, it is archived instead of deleted (with its stock items),
 * so their history stays; either way it is one undoable save.
 */
export async function deleteIngredient(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<{ archived: boolean } | null> {
  const used = await scope
    .selectFrom("recipe_lines")
    .innerJoin("recipes", "recipes.id", "recipe_lines.recipe_id")
    .select("recipes.name")
    .where("recipe_lines.ingredient_id", "=", id)
    .executeTakeFirst();
  if (used)
    throw new InputError(`The recipe "${used.name}" still uses this ingredient. Take it out of that recipe first.`, undefined, {
      key: 'The recipe "{{name}}" still uses this ingredient. Take it out of that recipe first.',
      values: { name: used.name },
    });
  const onMenu = await scope
    .selectFrom("menu_item_components")
    .innerJoin("menu_items", "menu_items.id", "menu_item_components.menu_item_id")
    .select("menu_items.name")
    .where("menu_item_components.ingredient_id", "=", id)
    .executeTakeFirst();
  if (onMenu)
    throw new InputError(`The dish "${onMenu.name}" still uses this ingredient. Take it off that dish first.`, undefined, {
      key: 'The dish "{{name}}" still uses this ingredient. Take it off that dish first.',
      values: { name: onMenu.name },
    });
  const ing = await scope.selectFrom("ingredients").select(["name", "archived_at"]).where("id", "=", id).executeTakeFirst();
  if (!ing || ing.archived_at != null) return null;
  const label = `Ingredient ${ing.name}`;
  const named = await Promise.all([
    scope.selectFrom("stock_items").select("id").where("ingredient_id", "=", id).execute(),
    scope.selectFrom("barcodes").select("id").where("ingredient_id", "=", id).executeTakeFirst(),
    scope.selectFrom("invoice_matches").select("id").where("ingredient_id", "=", id).executeTakeFirst(),
    scope.selectFrom("purchase_order_lines").select("id").where("ingredient_id", "=", id).executeTakeFirst(),
    scope.selectFrom("ingredient_packs").select("id").where("ingredient_id", "=", id).executeTakeFirst(),
  ]);
  const [stockItems, ...others] = named;
  if (stockItems.length || others.some(Boolean)) {
    const now = ctx.now ?? Date.now();
    for (const item of stockItems) await updateRow(scope, ctx, "stock_items", item.id, { archived_at: now }, label);
    await updateRow(scope, ctx, "ingredients", id, { archived_at: now }, label);
    return { archived: true };
  }
  await deleteRow(scope, ctx, "ingredients", id, label);
  return { archived: false };
}

/**
 * A person who may not confirm allergens says an ingredient nobody has checked contains none, so someone who may will look
 * (ADR 0028). Only a note: the list stays "not checked" and nothing is said to guests. Refused while the display is off, and for an
 * ingredient that already has a list. Saying it again keeps the first note.
 */
export async function proposeNone(scope: CompanyScope, ctx: ChangeContext, id: string) {
  if (!(await getAllergenDisplay(scope))) throw new InputError("The allergen display is switched off.");
  const row = await scope
    .selectFrom("ingredients")
    .select(["name", "kind", "allergens", "allergens_proposed_at"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) throw new InputError("That ingredient no longer exists.");
  if (row.kind === "prep") throw new InputError("This is made here and follows its recipe: change the recipe instead.");
  if (row.allergens != null) throw new InputError("This ingredient already has an allergen list. Change that list instead.");
  if (row.allergens_proposed_at != null) return;
  await updateRow(
    scope,
    ctx,
    "ingredients",
    id,
    { allergens_proposed_by: ctx.userId, allergens_proposed_at: ctx.now ?? Date.now() },
    `Ingredient ${row.name}`,
  );
}

/** Someone who may confirm allergens turns the note down: the ingredient stays "not checked". */
export async function turnDownProposal(scope: CompanyScope, ctx: ChangeContext, id: string) {
  const row = await scope.selectFrom("ingredients").select(["name", "allergens_proposed_at"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That ingredient no longer exists.");
  if (row.allergens_proposed_at == null) return;
  await updateRow(scope, ctx, "ingredients", id, { allergens_proposed_by: null, allergens_proposed_at: null }, `Ingredient ${row.name}`);
}
