import { InputError, UNIT_NAMES, type CompanyScope } from "@foodcost/db";
import { getRequest } from "./requests.ts";

/*
 * What suppliers answered (ADR 0039, phase R2), typed by hand, and the comparison of the answers. Nothing here changes a price of ours:
 * the answers stay on the request until a person uses them (phase R4). Prices are cents, a pack is the supplier's own words and size, and
 * only amounts of the same kind (weight, volume, pieces) are set against each other, the way the supplier comparison does it.
 */

/** What one kind of unit is worth in its base unit: grams, millilitres or pieces. */
const FAMILY: Record<string, { kind: "weight" | "volume" | "piece"; per: number }> = {
  g: { kind: "weight", per: 1 },
  kg: { kind: "weight", per: 1000 },
  oz: { kind: "weight", per: 28.349523 },
  lb: { kind: "weight", per: 453.59237 },
  ml: { kind: "volume", per: 1 },
  l: { kind: "volume", per: 1000 },
  each: { kind: "piece", per: 1 },
};

/** How many `to` units are in `qty` of `from`, or null when they are not the same kind of amount. */
export function convertSame(qty: number, from: string, to: string): number | null {
  const a = FAMILY[from];
  const b = FAMILY[to];
  if (!a || !b || a.kind !== b.kind) return null;
  return (qty * a.per) / b.per;
}

export interface TermsInput {
  deliveryCostCents?: unknown;
  minOrderCents?: unknown;
  freeDeliveryCents?: unknown;
  validUntil?: unknown;
  daysToPay?: unknown;
}
export interface AnswerInput {
  lineId?: unknown;
  available?: unknown;
  packName?: unknown;
  packQty?: unknown;
  packUnit?: unknown;
  packPriceCents?: unknown;
  leadTimeDays?: unknown;
  alternative?: unknown;
  /** `read` when the line came from a quote file the person confirmed; anything else is `typed`. */
  source?: unknown;
}
export interface AnswersInput {
  terms?: TermsInput;
  lines?: unknown;
}

const cents = (v: unknown, field: string): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000) throw new InputError("Amounts are whole cents, not below 0.", field);
  return n;
};
const days = (v: unknown, field: string): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 3650) throw new InputError("Days are whole numbers from 0 to 3,650.", field);
  return n;
};
const words = (v: unknown, max: number): string | null => (v == null ? null : String(v).trim().slice(0, max) || null);

/**
 * Saves what one supplier answered: its terms and the lines it answered (a line left out stays as it was, a line sent with nothing in it
 * is taken away). Only while the request is out. A supplier that answered is marked so.
 */
export async function saveAnswers(
  scope: CompanyScope,
  requestId: string,
  vendorId: string,
  input: AnswersInput,
  by: { userId: string | null },
  now = Date.now(),
): Promise<void> {
  await scope.lock(`price-request:${requestId}`);
  const r = await getRequest(scope, requestId);
  if (r.status !== "sent") throw new InputError("Mark the request as sent before you type in answers.");
  const sup = r.suppliers.find((s) => s.vendorId === vendorId);
  if (!sup) throw new InputError("That supplier is not on this request.", "vendorId");
  const t = input.terms ?? {};
  const validUntil = t.validUntil == null || t.validUntil === "" ? null : String(t.validUntil);
  if (validUntil !== null && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil))
    throw new InputError("Give the day the prices hold until as a date.", "validUntil");
  const lines = Array.isArray(input.lines) ? (input.lines as AnswerInput[]) : [];
  if (lines.length > 100) throw new InputError("A request has at most 100 lines.", "lines");
  const lineIds = new Map(r.lines.map((l) => [l.id, l]));
  const existing = new Map(
    (
      await scope
        .selectFrom("price_request_answers")
        .selectAll()
        .where("request_id", "=", requestId)
        .where("vendor_id", "=", vendorId)
        .execute()
    ).map((a) => [a.line_id, a]),
  );
  for (const raw of lines) {
    const lineId = String(raw?.lineId ?? "");
    if (!lineIds.has(lineId)) throw new InputError("One of those lines is not on this request.", "lines");
    const empty =
      raw.available == null && raw.packPriceCents == null && raw.packQty == null && !raw.alternative && raw.leadTimeDays == null;
    const old = existing.get(lineId);
    if (empty) {
      if (old) await scope.deleteFrom("price_request_answers").where("id", "=", old.id).execute();
      continue;
    }
    const available = raw.available === false || raw.available === 0 ? 0 : 1;
    let packQty: number | null = null;
    let packUnit: string | null = null;
    let packPrice: number | null = null;
    if (available) {
      packQty = raw.packQty == null || raw.packQty === "" ? null : Number(raw.packQty);
      if (packQty !== null && !(packQty > 0 && packQty < 1_000_000)) throw new InputError("The pack size is more than 0.", "packQty");
      packUnit = raw.packUnit == null || raw.packUnit === "" ? null : String(raw.packUnit);
      if (packUnit !== null && !(UNIT_NAMES as readonly string[]).includes(packUnit))
        throw new InputError("Choose a unit from the list.", "packUnit");
      packPrice = cents(raw.packPriceCents, "packPriceCents");
      if ((packQty === null) !== (packUnit === null)) throw new InputError("Give the pack size with its unit.", "packQty");
    }
    const row = {
      available,
      pack_name: words(raw.packName, 60),
      pack_qty: packQty,
      pack_unit: packUnit,
      pack_price_cents: packPrice,
      lead_time_days: days(raw.leadTimeDays, "leadTimeDays"),
      alternative: words(raw.alternative, 200),
      source: (raw.source === "read" ? "read" : "typed") as "typed" | "read",
      updated_by: by.userId,
      updated_at: now,
    };
    if (old) await scope.updateTable("price_request_answers").set(row).where("id", "=", old.id).execute();
    else
      await scope
        .insertInto("price_request_answers", {
          id: crypto.randomUUID(),
          request_id: requestId,
          vendor_id: vendorId,
          line_id: lineId,
          ...row,
        })
        .execute();
  }
  await scope
    .updateTable("price_request_suppliers")
    .set({
      delivery_cost_cents: cents(t.deliveryCostCents, "deliveryCostCents"),
      min_order_cents: cents(t.minOrderCents, "minOrderCents"),
      free_delivery_cents: cents(t.freeDeliveryCents, "freeDeliveryCents"),
      days_to_pay: days(t.daysToPay, "daysToPay"),
      valid_until: validUntil,
      status: "answered",
    })
    .where("request_id", "=", requestId)
    .where("vendor_id", "=", vendorId)
    .execute();
}

export interface SavedAnswer {
  lineId: string;
  available: boolean;
  packName: string | null;
  packQty: number | null;
  packUnit: string | null;
  packPriceCents: number | null;
  leadTimeDays: number | null;
  alternative: string | null;
}
export interface SavedTerms {
  deliveryCostCents: number | null;
  minOrderCents: number | null;
  freeDeliveryCents: number | null;
  daysToPay: number | null;
  validUntil: string | null;
}
/** What one supplier answered, for the form that types it in. */
export async function getAnswers(
  scope: CompanyScope,
  requestId: string,
  vendorId: string,
): Promise<{ terms: SavedTerms; lines: SavedAnswer[] }> {
  const sup = await scope
    .selectFrom("price_request_suppliers")
    .selectAll()
    .where("request_id", "=", requestId)
    .where("vendor_id", "=", vendorId)
    .executeTakeFirst();
  if (!sup) throw new InputError("That supplier is not on this request.", "vendorId");
  const rows = await scope
    .selectFrom("price_request_answers")
    .selectAll()
    .where("request_id", "=", requestId)
    .where("vendor_id", "=", vendorId)
    .execute();
  return {
    terms: {
      deliveryCostCents: sup.delivery_cost_cents,
      minOrderCents: sup.min_order_cents,
      freeDeliveryCents: sup.free_delivery_cents,
      daysToPay: sup.days_to_pay,
      validUntil: sup.valid_until,
    },
    lines: rows.map((a) => ({
      lineId: a.line_id,
      available: a.available === 1,
      packName: a.pack_name,
      packQty: a.pack_qty,
      packUnit: a.pack_unit,
      packPriceCents: a.pack_price_cents,
      leadTimeDays: a.lead_time_days,
      alternative: a.alternative,
    })),
  };
}

export interface Offer {
  vendorId: string;
  available: boolean;
  packName: string | null;
  packQty: number | null;
  packUnit: string | null;
  packPriceCents: number | null;
  /** Price of one unit of the request line (cents, a fraction), worked out only when the pack is the same kind of amount. */
  unitCents: number | null;
  /** Whole packs to cover the quantity, and what they cost. */
  packs: number | null;
  lineCents: number | null;
  leadTimeDays: number | null;
  alternative: string | null;
  /** How much dearer (+) or cheaper (-) than today's price on the price list, in percent. */
  againstTodayPercent: number | null;
  cheapest: boolean;
}
export interface CompareLine {
  lineId: string;
  ingredientId: string | null;
  name: string;
  qty: number;
  unit: string;
  /** What the price list says today for one unit of this line, when it can be worked out. */
  todayUnitCents: number | null;
  offers: Offer[];
}
export interface SupplierTotal {
  vendorId: string;
  name: string;
  status: string;
  terms: SavedTerms;
  /** Lines it priced, of all lines. */
  priced: number;
  goodsCents: number;
  deliveryCents: number;
  totalCents: number;
  /** True when it priced every line. */
  complete: boolean;
  belowMinimum: boolean;
  freeDelivery: boolean;
}
export interface Mix {
  /** Line id to supplier id: the cheapest priced offer of each line. */
  picks: Record<string, string>;
  goodsCents: number;
  deliveryCents: number;
  totalCents: number;
  suppliers: string[];
  /** Lines nobody priced. */
  unpriced: string[];
}
export interface Comparison {
  lines: CompareLine[];
  suppliers: SupplierTotal[];
  /** The cheapest single supplier that priced every line, with the delivery cost it asks. */
  bestSingle: { vendorId: string; totalCents: number } | null;
  bestMix: Mix | null;
  /** What the mix saves against the best single supplier, when both exist. */
  mixSavesCents: number | null;
}

const delivery = (t: SavedTerms, goods: number) =>
  t.freeDeliveryCents != null && goods >= t.freeDeliveryCents ? 0 : (t.deliveryCostCents ?? 0);

/**
 * The answers side by side: a row per request line and a column per supplier, with totals per supplier (whole packs, plus the delivery cost it
 * asked unless the free-delivery amount is reached), the cheapest single supplier and the cheapest mix. Terms a supplier did not give count as
 * none, and a line a supplier did not price is left out of its total, so `complete` says whether the total covers everything. No scores, no ranking
 * of suppliers beyond the cheapest price.
 */
export async function compareAnswers(scope: CompanyScope, requestId: string): Promise<Comparison> {
  const r = await getRequest(scope, requestId);
  const rows = await scope.selectFrom("price_request_answers").selectAll().where("request_id", "=", requestId).execute();
  const sups = await scope.selectFrom("price_request_suppliers").selectAll().where("request_id", "=", requestId).execute();
  const ingIds = r.lines.map((l) => l.ingredientId).filter((x): x is string => !!x);
  const ings = ingIds.length
    ? await scope.selectFrom("ingredients").select(["id", "pack_price_cents", "pack_qty", "pack_unit"]).where("id", "in", ingIds).execute()
    : [];
  const today = new Map(ings.map((i) => [i.id, i]));

  const lines: CompareLine[] = r.lines.map((l) => {
    const ing = l.ingredientId ? today.get(l.ingredientId) : undefined;
    let todayUnit: number | null = null;
    if (ing?.pack_price_cents != null && ing.pack_qty && ing.pack_unit) {
      const inLine = convertSame(ing.pack_qty, ing.pack_unit, l.unit);
      if (inLine) todayUnit = ing.pack_price_cents / inLine;
    }
    const offers: Offer[] = rows
      .filter((a) => a.line_id === l.id)
      .map((a) => {
        let unitCents: number | null = null;
        let packs: number | null = null;
        let lineCents: number | null = null;
        if (a.available === 1 && a.pack_price_cents != null && a.pack_qty && a.pack_unit) {
          const inLine = convertSame(a.pack_qty, a.pack_unit, l.unit);
          if (inLine) {
            unitCents = a.pack_price_cents / inLine;
            packs = Math.max(1, Math.ceil(l.qty / inLine - 1e-9));
            lineCents = packs * a.pack_price_cents;
          }
        }
        return {
          vendorId: a.vendor_id,
          available: a.available === 1,
          packName: a.pack_name,
          packQty: a.pack_qty,
          packUnit: a.pack_unit,
          packPriceCents: a.pack_price_cents,
          unitCents,
          packs,
          lineCents,
          leadTimeDays: a.lead_time_days,
          alternative: a.alternative,
          againstTodayPercent: unitCents != null && todayUnit ? Math.round(((unitCents - todayUnit) / todayUnit) * 1000) / 10 : null,
          cheapest: false,
        };
      });
    const best = Math.min(...offers.filter((o) => o.unitCents != null).map((o) => o.unitCents!));
    for (const o of offers) o.cheapest = o.unitCents != null && Math.abs(o.unitCents - best) < 1e-9;
    return { lineId: l.id, ingredientId: l.ingredientId, name: l.name, qty: l.qty, unit: l.unit, todayUnitCents: todayUnit, offers };
  });

  const suppliers: SupplierTotal[] = sups.map((s) => {
    const terms: SavedTerms = {
      deliveryCostCents: s.delivery_cost_cents,
      minOrderCents: s.min_order_cents,
      freeDeliveryCents: s.free_delivery_cents,
      daysToPay: s.days_to_pay,
      validUntil: s.valid_until,
    };
    const mine = lines.flatMap((l) => l.offers.filter((o) => o.vendorId === s.vendor_id && o.lineCents != null));
    const goods = mine.reduce((n, o) => n + o.lineCents!, 0);
    const deliveryCents = mine.length ? delivery(terms, goods) : 0;
    return {
      vendorId: s.vendor_id,
      name: s.vendor_name,
      status: s.status,
      terms,
      priced: mine.length,
      goodsCents: goods,
      deliveryCents,
      totalCents: goods + deliveryCents,
      complete: lines.length > 0 && mine.length === lines.length,
      belowMinimum: mine.length > 0 && terms.minOrderCents != null && goods < terms.minOrderCents,
      freeDelivery: mine.length > 0 && terms.freeDeliveryCents != null && goods >= terms.freeDeliveryCents,
    };
  });

  const complete = suppliers.filter((s) => s.complete);
  const single = complete.length ? complete.reduce((a, b) => (b.totalCents < a.totalCents ? b : a)) : null;

  let mix: Mix | null = null;
  const picks: Record<string, string> = {};
  const unpriced: string[] = [];
  for (const l of lines) {
    const priced = l.offers.filter((o) => o.lineCents != null);
    if (!priced.length) {
      unpriced.push(l.lineId);
      continue;
    }
    picks[l.lineId] = priced.reduce((a, b) => (b.lineCents! < a.lineCents! ? b : a)).vendorId;
  }
  if (Object.keys(picks).length) {
    const used = [...new Set(Object.values(picks))];
    let goods = 0;
    let deliveryCents = 0;
    for (const v of used) {
      const g = lines.reduce((n, l) => n + (picks[l.lineId] === v ? l.offers.find((o) => o.vendorId === v)!.lineCents! : 0), 0);
      goods += g;
      deliveryCents += delivery(suppliers.find((s) => s.vendorId === v)!.terms, g);
    }
    mix = { picks, goodsCents: goods, deliveryCents, totalCents: goods + deliveryCents, suppliers: used, unpriced };
  }
  return {
    lines,
    suppliers,
    bestSingle: single ? { vendorId: single.vendorId, totalCents: single.totalCents } : null,
    bestMix: mix,
    mixSavesCents: single && mix && mix.unpriced.length === 0 ? Math.max(0, single.totalCents - mix.totalCents) : null,
  };
}
