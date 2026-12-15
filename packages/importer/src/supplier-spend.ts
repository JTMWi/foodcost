import type { CompanyScope } from "@foodcost/db";
import { supplierPeriodRange, supplierPriceChanges, type Report, type SupplierPeriod } from "@foodcost/kitchen";
import { supplierReliability, type SupplierReliability } from "@foodcost/stock";
import type { InvoiceCharge, MatchedLine } from "./invoices.ts";

/**
 * What was bought from each supplier in a period, read from the applied invoices (supplier statistics, phase 4). Nothing is
 * stored: the invoice lines as they were read are added up. An invoice counts on the date printed on it, or on the day it was
 * applied when it has none. Amounts are the line totals as printed, so without VAT where the invoice lists prices without it.
 */
export interface SupplierSpend {
  /** null: invoices applied with a supplier name that is no supplier of the price list (any more). */
  vendorId: string | null;
  name: string;
  invoices: number;
  /** The product lines. */
  goodsCents: number;
  /** Transport, deposits and other charges; only from invoices read since they are kept. */
  chargesCents: number;
  /** The product lines per ingredient they were matched with when the invoice was read. */
  byIngredient: Map<string, number>;
}

const key = (name: string) => name.trim().toLowerCase();
const DAY = 86_400_000;

export function invoiceMoment(date: string, appliedAt: number): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const t = Date.parse(`${date}T12:00:00Z`);
    // A date read wrong (years away from the day it was applied) is not believed.
    if (Number.isFinite(t) && Math.abs(t - appliedAt) < 400 * DAY) return t;
  }
  return appliedAt;
}

export async function supplierSpend(scope: CompanyScope, opts: { from: number; to: number }): Promise<SupplierSpend[]> {
  const rows = await scope
    .selectFrom("invoices")
    .select(["vendor_id", "vendor_name", "invoice_date", "applied_at", "lines", "charges"])
    .where("applied_at", "is not", null)
    // The printed date decides, and it can be a year from the day of applying: read wide, then keep what falls in the period.
    .where("applied_at", ">=", opts.from - 400 * DAY)
    .orderBy("applied_at")
    .execute();
  const by = new Map<string, SupplierSpend>();
  for (const r of rows) {
    const at = invoiceMoment(r.invoice_date, Number(r.applied_at));
    if (at < opts.from || at >= opts.to) continue;
    let lines: Partial<MatchedLine>[];
    let charges: InvoiceCharge[];
    try {
      lines = JSON.parse(r.lines) as Partial<MatchedLine>[];
      charges = r.charges ? (JSON.parse(r.charges) as InvoiceCharge[]) : [];
    } catch {
      continue;
    }
    if (!Array.isArray(lines)) continue;
    const k = r.vendor_id ?? `name:${key(r.vendor_name)}`;
    const s =
      by.get(k) ??
      by
        .set(k, { vendorId: r.vendor_id, name: r.vendor_name, invoices: 0, goodsCents: 0, chargesCents: 0, byIngredient: new Map() })
        .get(k)!;
    s.invoices++;
    for (const l of lines) {
      const cents =
        l.invoiceTotalCents ??
        (l.quantity != null && l.invoiceUnitPriceCents != null ? Math.round(l.quantity * l.invoiceUnitPriceCents) : 0);
      if (!Number.isFinite(cents) || cents <= 0) continue;
      s.goodsCents += cents;
      const id = l.match?.ingredientId;
      if (id) s.byIngredient.set(id, (s.byIngredient.get(id) ?? 0) + cents);
    }
    if (Array.isArray(charges)) for (const c of charges) if (Number.isFinite(c?.cents) && c.cents > 0) s.chargesCents += c.cents;
  }
  return [...by.values()];
}

/** What was spent on each ingredient in the twelve months before `now`, over all suppliers: the product lines of applied invoices. */
export async function spendByIngredient(scope: CompanyScope, now = Date.now()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const s of await supplierSpend(scope, { from: now - 365 * DAY, to: now + DAY }))
    for (const [id, cents] of s.byIngredient) out.set(id, (out.get(id) ?? 0) + cents);
  return out;
}

export interface SupplierOverviewRow {
  vendorId: string | null;
  name: string;
  /** null: no applied invoice in the period. */
  spend: { invoices: number; goodsCents: number; chargesCents: number } | null;
  /**
   * The price change weighted by what was bought: each product's change counts for the money spent on it in the period.
   * null when nothing bought in the period has a price to follow. `covered` is that money, of `goodsCents`.
   */
  weighted: { percent: number; coveredCents: number } | null;
  /** The plain average over the supplier's products, as on the price changes screen; null when it has none. */
  averagePercent: number | null;
  reliability: Omit<SupplierReliability, "vendorId" | "name"> | null;
}

/** Per supplier: what was bought, the weighted price change beside the plain one, and how the orders came in. */
export async function supplierOverview(
  scope: CompanyScope,
  period: string,
  now = Date.now(),
): Promise<{ period: SupplierPeriod; from: number; to: number; suppliers: SupplierOverviewRow[] }> {
  const range = await supplierPeriodRange(scope, period, now);
  const spend = await supplierSpend(scope, range);
  const prices = await supplierPriceChanges(scope, range);
  const reliability = await supplierReliability(scope, range);
  const names = new Map((await scope.selectFrom("vendors").select(["id", "name"]).execute()).map((v) => [v.id, v.name]));
  const rows = new Map<string, SupplierOverviewRow>();
  const row = (vendorId: string | null, name: string) => {
    const k = vendorId ?? `name:${key(name)}`;
    return (
      rows.get(k) ??
      rows
        .set(k, {
          vendorId,
          name: (vendorId && names.get(vendorId)) || name,
          spend: null,
          weighted: null,
          averagePercent: null,
          reliability: null,
        })
        .get(k)!
    );
  };
  for (const s of spend) {
    const r = row(s.vendorId, s.name);
    r.spend = { invoices: s.invoices, goodsCents: s.goodsCents, chargesCents: s.chargesCents };
    const items = prices.suppliers.find((p) => p.vendorId != null && p.vendorId === s.vendorId)?.items ?? [];
    let covered = 0;
    let sum = 0;
    for (const i of items) {
      const cents = s.byIngredient.get(i.ingredientId) ?? 0;
      covered += cents;
      sum += cents * i.percent;
    }
    if (covered > 0) r.weighted = { percent: Math.round((sum / covered) * 10_000) / 10_000, coveredCents: covered };
  }
  for (const p of prices.suppliers) {
    // Products without a supplier have nothing to say here unless something else names that row.
    if (p.vendorId == null) continue;
    const r = row(p.vendorId, p.name);
    if (p.products) r.averagePercent = p.averagePercent;
  }
  for (const { vendorId, name, ...rest } of reliability) row(vendorId, name).reliability = rest;
  const suppliers = [...rows.values()]
    .filter((r) => r.spend || r.reliability)
    .sort((x, y) => (y.spend?.goodsCents ?? 0) - (x.spend?.goodsCents ?? 0) || x.name.localeCompare(y.name));
  return { ...range, suppliers };
}

const euros = (cents: number) => Math.round(cents) / 100;

/** One row per supplier, for the CSV download. */
export function supplierOverviewTable(suppliers: SupplierOverviewRow[]): Report {
  return {
    columns: [
      ["supplier", "Supplier"],
      ["invoices", "Invoices"],
      ["goods", "Bought"],
      ["charges", "Delivery and other charges"],
      ["weighted", "Price change weighted by what was bought %"],
      ["average", "Price change, plain average %"],
      ["orders", "Orders received"],
      ["fill", "Packs that came in %"],
      ["short", "Lines that came short"],
      ["days", "Days from order to delivery"],
    ],
    rows: suppliers.map((s) => ({
      supplier: s.name || "No supplier",
      invoices: s.spend?.invoices ?? 0,
      goods: s.spend ? euros(s.spend.goodsCents) : null,
      charges: s.spend ? euros(s.spend.chargesCents) : null,
      weighted: s.weighted ? Math.round(s.weighted.percent * 100) / 100 : null,
      average: s.averagePercent == null ? null : Math.round(s.averagePercent * 100) / 100,
      orders: s.reliability?.orders ?? 0,
      fill: s.reliability?.fillPercent ?? null,
      short: s.reliability?.linesShort ?? null,
      days: s.reliability?.averageDays ?? null,
    })),
  };
}
