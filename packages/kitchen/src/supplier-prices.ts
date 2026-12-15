import { businessDate, type CompanyScope } from "@foodcost/db";
import { unitPrice } from "@foodcost/costing";
import { InputError } from "./errors.ts";
import { loadChanges, pointsFor, type PricePoint } from "./prices.ts";
import type { Report } from "./reports.ts";

/**
 * How much each supplier's prices moved between two moments, read from the price history (ADR 0005): nothing is stored.
 *
 * A product's price is followed step by step, as price per kg, l or piece, so a new pack size at the same price per kg is no
 * change. A step counts for the supplier the product had before and after it; a step on which the supplier changed is nobody's
 * price rise and is left out, and so is a step that can't be compared (no price on one side, or kg against pieces). Steps
 * multiply, so a price typed wrong and put back the next day ends at 0 %.
 *
 * A supplier's figure is the plain average over its products: the ones that had a step with it, and the ones priced with it at
 * the end of the period that did not move (0 %).
 */
export interface SupplierItem {
  ingredientId: string;
  name: string;
  /** Change in price per kg, l or piece over the period, in percent; 0 when it did not move. */
  percent: number;
  from: { cents: number; per: "kg" | "l" | "each" };
  to: { cents: number; per: "kg" | "l" | "each" };
  /** How many price changes the percentage stands on. */
  changes: number;
  lastChange: number | null;
}
export interface SupplierPrices {
  /** null: products without a supplier. */
  vendorId: string | null;
  /** "" for no supplier, or for one that no longer exists. */
  name: string;
  products: number;
  up: number;
  down: number;
  same: number;
  averagePercent: number;
  changes: number;
  items: SupplierItem[];
}
export interface SupplierPriceReport {
  from: number;
  to: number;
  suppliers: SupplierPrices[];
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const NONE = "";

export async function supplierPriceChanges(scope: CompanyScope, opts: { from: number; to: number }): Promise<SupplierPriceReport> {
  const { from, to } = opts;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to)
    throw new InputError("Choose a period that ends after it starts.", "from");
  const ings = await scope.selectFrom("ingredients").selectAll().where("kind", "!=", "prep").execute();
  const vendors = new Map((await scope.selectFrom("vendors").select(["id", "name"]).execute()).map((v) => [v.id, v.name]));
  const changes = await loadChanges(scope);
  const by = new Map<string, SupplierItem[]>();
  const add = (vendorId: string | null, item: SupplierItem) => {
    const k = vendorId ?? NONE;
    by.set(k, [...(by.get(k) ?? []), item]);
  };
  for (const ing of ings) {
    const pts = pointsFor(changes, ing.id, ing, Date.now());
    // What it was when the period began (nothing, for a product added later), then every change inside the period.
    const start = pts.filter((p) => p.at === null || p.at <= from).at(-1);
    const inside = pts.filter((p) => p.at !== null && p.at > from && p.at <= to);
    const walk: PricePoint[] = start ? [start, ...inside] : inside;
    if (!walk.length) continue;
    const moved = new Map<
      string,
      { factor: number; changes: number; from: SupplierItem["from"]; to: SupplierItem["to"]; last: number | null }
    >();
    for (let i = 1; i < walk.length; i++) {
      const a = walk[i - 1]!;
      const b = walk[i]!;
      if (a.vendorId !== b.vendorId || !a.unitPrice || !b.unitPrice || a.unitPrice.per !== b.unitPrice.per || !(a.unitPrice.cents > 0))
        continue;
      if (a.unitPrice.cents === b.unitPrice.cents) continue;
      const k = b.vendorId ?? NONE;
      const m = moved.get(k) ?? { factor: 1, changes: 0, from: a.unitPrice, to: b.unitPrice, last: null };
      m.factor *= b.unitPrice.cents / a.unitPrice.cents;
      m.changes += 1;
      m.to = b.unitPrice;
      m.last = b.at;
      moved.set(k, m);
    }
    for (const [k, m] of moved)
      add(k || null, {
        ingredientId: ing.id,
        name: ing.name,
        percent: r4((m.factor - 1) * 100) + 0, // + 0: never -0
        from: m.from,
        to: m.to,
        changes: m.changes,
        lastChange: m.last,
      });
    // Priced with a supplier when the period ended and not moved with it: part of that supplier's average, at 0 %.
    const end = walk.at(-1)!;
    if (end.unitPrice && ing.archived_at == null && !moved.has(end.vendorId ?? NONE))
      add(end.vendorId, {
        ingredientId: ing.id,
        name: ing.name,
        percent: 0,
        from: end.unitPrice,
        to: end.unitPrice,
        changes: 0,
        lastChange: null,
      });
  }
  const suppliers = [...by].map(([k, items]): SupplierPrices => {
    items.sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name));
    return {
      vendorId: k || null,
      name: k ? (vendors.get(k) ?? "") : "",
      products: items.length,
      up: items.filter((i) => i.percent > 0).length,
      down: items.filter((i) => i.percent < 0).length,
      same: items.filter((i) => i.percent === 0).length,
      averagePercent: r4(items.reduce((sum, i) => sum + i.percent, 0) / items.length) + 0,
      changes: items.reduce((sum, i) => sum + i.changes, 0),
      items,
    };
  });
  suppliers.sort((a, b) => b.averagePercent - a.averagePercent || a.name.localeCompare(b.name));
  return { from, to, suppliers };
}

export const SUPPLIER_PERIODS = ["30", "90", "365", "year"] as const;
export type SupplierPeriod = (typeof SUPPLIER_PERIODS)[number];
const DAY = 86_400_000;

/** The first moment of 1 January of `year` on the wall clock of `timeZone`. */
export function yearStart(year: number, timeZone: string): number {
  const first = `${year}-01-01`;
  // Midnight there is within 15 hours of midnight UTC; the day changes exactly once in between.
  let lo = Date.UTC(year, 0, 1) - 15 * 3_600_000;
  let hi = Date.UTC(year, 0, 1) + 15 * 3_600_000;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (businessDate(mid, timeZone, 0) >= first) hi = mid;
    else lo = mid;
  }
  return Math.round(hi / 60_000) * 60_000;
}

/**
 * The figures for one of the periods the screen offers: the last 30, 90 or 365 days, or this year so far with the whole of
 * last year beside it (`previous`). Years begin at midnight in the time zone of the business.
 */
export async function supplierPriceReport(
  scope: CompanyScope,
  period: string,
  now = Date.now(),
): Promise<SupplierPriceReport & { period: SupplierPeriod; previous: SupplierPriceReport | null }> {
  const p = SUPPLIER_PERIODS.find((x) => x === period);
  if (!p) throw new InputError("Choose 30 days, 90 days, 12 months or this year.", "period");
  if (p !== "year") return { period: p, ...(await supplierPriceChanges(scope, { from: now - Number(p) * DAY, to: now })), previous: null };
  const site = await scope.selectFrom("sites").select("time_zone").orderBy("created_at").orderBy("id").executeTakeFirst();
  const zone = site?.time_zone ?? "Europe/Brussels";
  const year = Number(businessDate(now, zone, 0).slice(0, 4));
  const start = yearStart(year, zone);
  return {
    period: p,
    ...(await supplierPriceChanges(scope, { from: start, to: Math.max(now, start + 1) })),
    previous: await supplierPriceChanges(scope, { from: yearStart(year - 1, zone), to: start }),
  };
}

/** The two moments one of the periods runs between; "year" starts at midnight on 1 January in the time zone of the business. */
export async function supplierPeriodRange(
  scope: CompanyScope,
  period: string,
  now = Date.now(),
): Promise<{ period: SupplierPeriod; from: number; to: number }> {
  const p = SUPPLIER_PERIODS.find((x) => x === period);
  if (!p) throw new InputError("Choose 30 days, 90 days, 12 months or this year.", "period");
  if (p !== "year") return { period: p, from: now - Number(p) * DAY, to: now };
  const site = await scope.selectFrom("sites").select("time_zone").orderBy("created_at").orderBy("id").executeTakeFirst();
  const zone = site?.time_zone ?? "Europe/Brussels";
  const start = yearStart(Number(businessDate(now, zone, 0).slice(0, 4)), zone);
  return { period: p, from: start, to: Math.max(now, start + 1) };
}

const PER = { kg: "kg", l: "l", each: "piece" } as const;
const euros = (cents: number) => Math.round(cents) / 100;

/** One row per supplier and product, for the CSV download. */
export function supplierPricesTable(report: SupplierPriceReport): Report {
  return {
    columns: [
      ["supplier", "Supplier"],
      ["product", "Product"],
      ["before", "Price before"],
      ["now", "Price at the end"],
      ["per", "Per"],
      ["percent", "Change %"],
      ["changes", "Price changes"],
      ["supplierAverage", "Supplier average %"],
    ],
    rows: report.suppliers.flatMap((s) =>
      s.items.map((i) => ({
        supplier: s.name || (s.vendorId ? "A supplier that was removed" : "No supplier"),
        product: i.name,
        before: euros(i.from.cents),
        now: euros(i.to.cents),
        per: PER[i.to.per],
        percent: Math.round(i.percent * 100) / 100,
        changes: i.changes,
        supplierAverage: Math.round(s.averagePercent * 100) / 100,
      })),
    ),
  };
}

/* ---------------- the same product at two suppliers (phase 2) ---------------- */

export interface GroupOffer {
  vendorId: string;
  vendorName: string;
  ingredientId: string;
  ingredient: string;
  unitCents: number;
  priceCents: number;
  packQty: number;
  packUnit: string;
  cheapest: boolean;
  /** The one recipes are costed with today (the group's default). */
  used: boolean;
}
export interface GroupComparison {
  groupId: string;
  group: string;
  per: "kg" | "l" | "each";
  offers: GroupOffer[];
  /** How much dearer the dearest is than the cheapest, in percent. */
  spreadPercent: number;
  /** Members left out: no price, no supplier, or priced per something else (kg against pieces). */
  leftOut: number;
  /**
   * What buying everything of this product at the cheapest supplier would have saved, on what was spent on it in the last
   * twelve months (from the applied invoices) at today's prices. null when the caller gave no spend, or nothing was bought.
   */
  saving: { spentCents: number; savingCents: number; vendorName: string } | null;
}

/**
 * Interchangeable ingredients (a group such as "Tomato") that come from two or more suppliers, with each supplier's price per
 * kg, l or piece from the price list. One offer per supplier (its cheapest in the group); only prices per the same thing are
 * compared, the kind most members are priced in. Biggest difference first.
 */
export async function groupComparison(
  scope: CompanyScope,
  opts: { spendByIngredient?: Map<string, number> } = {},
): Promise<GroupComparison[]> {
  const groups = await scope.selectFrom("ingredient_groups").select(["id", "name", "default_ingredient_id"]).execute();
  if (!groups.length) return [];
  const vendors = new Map((await scope.selectFrom("vendors").select(["id", "name"]).execute()).map((v) => [v.id, v.name]));
  const ings = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "group_id", "vendor_id", "pack_price_cents", "pack_qty", "pack_unit"])
    .where("group_id", "is not", null)
    .where("archived_at", "is", null)
    .execute();
  const out: GroupComparison[] = [];
  for (const g of groups) {
    const members = ings.filter((i) => i.group_id === g.id);
    const priced = members.flatMap((i) => {
      const u =
        i.vendor_id && vendors.has(i.vendor_id) && i.pack_price_cents != null && i.pack_qty && i.pack_unit
          ? unitPrice({ priceCents: i.pack_price_cents, packQty: i.pack_qty, packUnit: i.pack_unit })
          : null;
      return u && u.cents > 0 ? [{ i, u }] : [];
    });
    const count = (per: string) => priced.filter((x) => x.u.per === per).length;
    const per = (["kg", "l", "each"] as const).reduce((best, k) => (count(k) > count(best) ? k : best), "kg" as "kg" | "l" | "each");
    const bySupplier = new Map<string, (typeof priced)[number]>();
    for (const x of priced.filter((x) => x.u.per === per).sort((a, b) => a.u.cents - b.u.cents || a.i.name.localeCompare(b.i.name)))
      if (!bySupplier.has(x.i.vendor_id!)) bySupplier.set(x.i.vendor_id!, x);
    if (bySupplier.size < 2) continue;
    const list = [...bySupplier.values()];
    const lo = list[0]!.u.cents;
    const hi = list.at(-1)!.u.cents;
    // Every member priced per the same thing counts, also a second, dearer product of a supplier already in the list.
    let spent = 0;
    let saved = 0;
    for (const x of priced.filter((x) => x.u.per === per)) {
      const cents = opts.spendByIngredient?.get(x.i.id) ?? 0;
      spent += cents;
      if (x.u.cents > lo) saved += cents * (1 - lo / x.u.cents);
    }
    out.push({
      groupId: g.id,
      group: g.name,
      per,
      offers: list.map((x) => ({
        vendorId: x.i.vendor_id!,
        vendorName: vendors.get(x.i.vendor_id!)!,
        ingredientId: x.i.id,
        ingredient: x.i.name,
        unitCents: x.u.cents,
        priceCents: x.i.pack_price_cents!,
        packQty: x.i.pack_qty!,
        packUnit: x.i.pack_unit!,
        cheapest: x.u.cents === lo,
        used: x.i.id === g.default_ingredient_id,
      })),
      spreadPercent: r4(((hi - lo) / lo) * 100),
      leftOut: members.length - priced.filter((x) => x.u.per === per).length,
      saving:
        spent > 0
          ? { spentCents: Math.round(spent), savingCents: Math.round(saved), vendorName: vendors.get(list[0]!.i.vendor_id!)! }
          : null,
    });
  }
  return out.sort((a, b) => b.spreadPercent - a.spreadPercent || a.group.localeCompare(b.group));
}

/** One row per product and supplier, for the CSV download: the groups first, then what invoices say (rows the caller adds). */
export function comparisonTable(
  groups: GroupComparison[],
  invoices: {
    ingredient: string;
    per: string;
    spreadPercent: number;
    suppliers: { vendorName: string; unitCents: number; cheapest: boolean }[];
  }[],
): Report {
  const per = (p: string) => PER[p as keyof typeof PER] ?? p;
  return {
    columns: [
      ["from", "From"],
      ["product", "Product"],
      ["supplier", "Supplier"],
      ["ingredient", "Ingredient"],
      ["price", "Price"],
      ["per", "Per"],
      ["cheapest", "Cheapest"],
      ["spread", "Dearest above cheapest %"],
      ["bought", "Bought in 12 months"],
      ["saving", "Saved per year at the cheapest"],
    ],
    rows: [
      ...groups.flatMap((g) =>
        g.offers.map((o) => ({
          from: "Price list",
          product: g.group,
          supplier: o.vendorName,
          ingredient: o.ingredient,
          price: euros(o.unitCents),
          per: per(g.per),
          cheapest: o.cheapest,
          spread: Math.round(g.spreadPercent * 100) / 100,
          bought: g.saving ? euros(g.saving.spentCents) : null,
          saving: g.saving ? euros(g.saving.savingCents) : null,
        })),
      ),
      ...invoices.flatMap((r) =>
        r.suppliers.map((s) => ({
          from: "Invoices",
          product: r.ingredient,
          supplier: s.vendorName,
          ingredient: r.ingredient,
          price: euros(s.unitCents),
          per: per(r.per),
          cheapest: s.cheapest,
          spread: Math.round(r.spreadPercent * 100) / 100,
          bought: null,
          saving: null,
        })),
      ),
    ],
  };
}
