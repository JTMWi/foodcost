import type { CompanyScope } from "@foodcost/db";
import { InputError, type Report } from "@foodcost/kitchen";
import type { Pack } from "@foodcost/costing";
import { inGroup, loadPacks, siteOf, stockValue, valueThen, type StockGroup } from "./stock.ts";
import { getStocktake, listStocktakes, type StocktakeHead } from "./stocktake.ts";

/**
 * Stock numbers (ADR 0009, Phase 4): what the stock is worth, where food went
 * between two stocktakes, and what was thrown away and why. Read only, from
 * levels, counts and movement events. What is in stock now is worth today's
 * prices; what happened in a past period is worth the prices of that moment,
 * which each movement and count carries (`unitCents`; events from before that
 * was kept fall back to today's price). Only for roles that see costs and
 * reports: the server checks.
 */

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
/** Cents as the company's money with two decimals, for a CSV. */
const inMoney = (cents: number | null | undefined) => (cents == null ? null : Math.round(cents) / 100);
/** Signed value of a signed amount at the price of its moment (else today's), or null without a usable price. */
const signedValue = (qty: number, unit: string, p: Pack | null, unitCents?: number | null) => {
  const v = valueThen(Math.abs(qty), unit, unitCents, p);
  return v == null ? null : Math.sign(qty) * Math.round(v);
};

/** A sum of money that may have parts without a price: null only when nothing in it could be priced. */
class Money {
  cents = 0;
  priced = false;
  missing = false;
  add(v: number | null) {
    if (v == null) this.missing = true;
    else {
      this.cents += v;
      this.priced = true;
    }
  }
  get value(): number | null {
    return this.missing && !this.priced ? null : Math.round(this.cents);
  }
}

/** Every item of a site, archived ones too (old events still name them). */
async function itemsOf(scope: CompanyScope, siteId: string) {
  const rows = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select([
      "stock_items.id",
      "stock_items.ingredient_id",
      "stock_items.unit",
      "stock_items.archived_at",
      "ingredients.name",
      "ingredients.name_key",
      "ingredients.kind",
    ])
    .where("stock_items.site_id", "=", siteId)
    .orderBy("ingredients.name_key")
    .execute();
  return new Map(rows.map((r) => [r.id, r]));
}

// ---------------------------------------------------------------- value

export interface ValueReport {
  sites: {
    id: string;
    name: string;
    valueCents: number;
    unpriced: number;
    locations: {
      id: string;
      name: string;
      valueCents: number;
      items: { itemId: string; name: string; qty: number; unit: string; valueCents: number | null }[];
    }[];
  }[];
  valueCents: number;
  unpriced: number;
}

/** What the stock in every place is worth at today's prices, per site and location. */
export async function stockValueReport(scope: CompanyScope, opts: { group?: StockGroup | null } = {}): Promise<ValueReport> {
  const sites = await scope.selectFrom("sites").select(["id", "name"]).where("archived_at", "is", null).orderBy("created_at").execute();
  const price = await loadPacks(scope);
  const out: ValueReport = { sites: [], valueCents: 0, unpriced: 0 };
  for (const site of sites) {
    const locations = await scope
      .selectFrom("stock_locations")
      .select(["id", "name"])
      .where("site_id", "=", site.id)
      .where("archived_at", "is", null)
      .orderBy("position")
      .orderBy("name_key")
      .execute();
    const items = [...(await itemsOf(scope, site.id)).values()].filter((i) => i.archived_at == null && inGroup(i.kind, opts.group));
    const levels = items.length
      ? await scope
          .selectFrom("stock_levels")
          .select(["stock_item_id", "location_id", "qty"])
          .where(
            "stock_item_id",
            "in",
            items.map((i) => i.id),
          )
          .execute()
      : [];
    const s: ValueReport["sites"][number] = { id: site.id, name: site.name, valueCents: 0, unpriced: 0, locations: [] };
    const unpricedItems = new Set<string>();
    for (const loc of locations) {
      const lines = items.flatMap((i) => {
        const l = levels.find((x) => x.stock_item_id === i.id && x.location_id === loc.id);
        if (!l) return [];
        const v = stockValue(l.qty, i.unit, price(i.ingredient_id));
        if (v == null) unpricedItems.add(i.id);
        return [{ itemId: i.id, name: i.name, qty: r4(l.qty), unit: i.unit, valueCents: v == null ? null : Math.round(v) }];
      });
      const valueCents = lines.reduce((t, x) => t + (x.valueCents ?? 0), 0);
      s.locations.push({ id: loc.id, name: loc.name, valueCents, items: lines });
      s.valueCents += valueCents;
    }
    s.unpriced = unpricedItems.size;
    out.sites.push(s);
    out.valueCents += s.valueCents;
    out.unpriced += s.unpriced;
  }
  return out;
}

export function valueTable(v: ValueReport): Report {
  return {
    columns: [
      ["site", "Site"],
      ["location", "Location"],
      ["item", "Item"],
      ["qty", "Quantity"],
      ["unit", "Unit"],
      ["value", "Value"],
    ],
    rows: v.sites.flatMap((s) =>
      s.locations.flatMap((l) =>
        l.items.map((i) => ({ site: s.name, location: l.name, item: i.name, qty: i.qty, unit: i.unit, value: inMoney(i.valueCents) })),
      ),
    ),
  };
}

// ---------------------------------------------------------------- usage and variance

export interface UsageLine {
  itemId: string;
  name: string;
  unit: string;
  /** Found in the first stocktake. */
  opening: number;
  /** Deliveries in between (and stock moved in from a place not counted in both). */
  received: number;
  /** Found in the second stocktake. */
  closing: number;
  /** opening + received - closing: what really went. */
  used: number;
  /** What the recipes made and dishes sold in between say should have gone. */
  expected: number;
  /** Recorded as thrown away in between. */
  wasted: number;
  /** used - expected - wasted: gone without a record (more than 0) or more left than the records say (less than 0). */
  gap: number;
  usedCents: number | null;
  expectedCents: number | null;
  wastedCents: number | null;
  gapCents: number | null;
  /** Places of this item counted in only one of the two stocktakes; they are left out. */
  placesLeftOut: number;
}

export interface UsageReport {
  site: { id: string; name: string };
  from: StocktakeHead;
  to: StocktakeHead;
  items: UsageLine[];
  /** Items counted in only one of the two stocktakes. */
  notInBoth: { itemId: string; name: string }[];
  usedCents: number;
  expectedCents: number;
  wastedCents: number;
  gapCents: number;
  unpriced: number;
}

/** The last two finished stocktakes at a site, oldest first, or null when there aren't two yet. */
export async function lastTwoStocktakes(scope: CompanyScope, opts: { siteId?: string | null } = {}): Promise<[string, string] | null> {
  const done = (await listStocktakes(scope, { siteId: opts.siteId, limit: 100 })).filter((t) => t.status === "finished");
  return done.length >= 2 ? [done[1]!.id, done[0]!.id] : null;
}

/**
 * Usage between two finished stocktakes of one site, per item. Each place
 * (item in a location) is followed from its last count in the first stocktake
 * to its last count in the second, so stock that moved while a stocktake ran
 * lands on the right side. Made, sold and thrown-away amounts include what was
 * short at the time (stock already at 0 in the app).
 */
export async function usageReport(
  scope: CompanyScope,
  input: { fromId: string; toId: string; group?: StockGroup | null },
): Promise<UsageReport> {
  const [a, b] = [await getStocktake(scope, input.fromId), await getStocktake(scope, input.toId, { withValue: true })];
  if (a.siteId !== b.siteId) throw new InputError("Choose two stocktakes of the same site.", "to");
  if (a.status !== "finished" || b.status !== "finished")
    throw new InputError("Choose two finished stocktakes.", a.status !== "finished" ? "from" : "to");
  if (a.startedAt >= b.startedAt) throw new InputError("The first stocktake must come before the second.", "from");
  const site = await siteOf(scope, a.siteId);
  const items = await itemsOf(scope, site.id);
  const price = await loadPacks(scope);
  // What was used and what is unaccounted for is worth the price at the second count.
  const closingCents = new Map(b.items.map((i) => [i.itemId, i.unitCents ?? null]));

  const key = (itemId: string, locationId: string) => `${itemId}|${locationId}`;
  const open = new Map(a.counts.map((c) => [key(c.itemId, c.locationId), c]));
  const close = new Map(b.counts.map((c) => [key(c.itemId, c.locationId), c]));
  type Acc = {
    opening: number;
    received: number;
    closing: number;
    expected: number;
    wasted: number;
    expectedMoney: Money;
    wastedMoney: Money;
    left: number;
    start: number;
    end: number;
  };
  const acc = new Map<string, Acc>();
  const get = (itemId: string) => {
    let x = acc.get(itemId);
    if (!x)
      acc.set(
        itemId,
        (x = {
          opening: 0,
          received: 0,
          closing: 0,
          expected: 0,
          wasted: 0,
          expectedMoney: new Money(),
          wastedMoney: new Money(),
          left: 0,
          start: Infinity,
          end: -Infinity,
        }),
      );
    return x;
  };
  const seen = new Set<string>();
  for (const [k, o] of open) {
    const c = close.get(k);
    const x = get(o.itemId);
    if (!c) {
      x.left++;
      continue;
    }
    seen.add(o.itemId);
    x.opening += o.qty;
    x.closing += c.qty;
    x.start = Math.min(x.start, o.at);
    x.end = Math.max(x.end, c.at);
  }
  for (const [k, c] of close) if (!open.has(k)) get(c.itemId).left++;

  const first = Math.min(...a.counts.map((c) => c.at));
  const last = Math.max(...b.counts.map((c) => c.at));
  const events = !seen.size
    ? []
    : await scope
        .selectFrom("events")
        .select(["type", "payload", "at"])
        .where("site_id", "=", site.id)
        .where("type", "in", ["production.made", "sale.recorded", "stock.wasted", "stock.received", "stock.moved", "stock.transferred"])
        .where("training", "=", 0)
        .where("at", ">", first)
        .where("at", "<=", last)
        .execute();
  for (const e of events) {
    const p = JSON.parse(e.payload) as {
      moves?: { itemId: string; locationId: string; qty: number; unitCents?: number }[];
      short?: { itemId: string; qty: number; unitCents?: number }[];
    };
    const then = (itemId: string, qty: number, unitCents?: number) => {
      const it = items.get(itemId);
      return it ? valueThen(qty, it.unit, unitCents, price(it.ingredient_id)) : null;
    };
    for (const m of p.moves ?? []) {
      const k = key(m.itemId, m.locationId);
      const o = open.get(k);
      const c = close.get(k);
      if (!o || !c || e.at <= o.at || e.at > c.at) continue;
      const x = get(m.itemId);
      if (e.type === "stock.received" || e.type === "stock.moved" || e.type === "stock.transferred")
        x.received += m.qty; // moved: signed
      else if (e.type === "stock.wasted") {
        x.wasted += m.qty;
        x.wastedMoney.add(then(m.itemId, m.qty, m.unitCents));
      } else if (m.qty < 0)
        x.received -= m.qty; // a recipe made for stock: what it put into its own stock came in
      else {
        x.expected += m.qty;
        x.expectedMoney.add(then(m.itemId, m.qty, m.unitCents));
      }
    }
    for (const s of p.short ?? []) {
      const x = acc.get(s.itemId);
      if (!x || !seen.has(s.itemId) || e.at <= x.start || e.at > x.end) continue;
      if (e.type === "stock.wasted") {
        x.wasted += s.qty;
        x.wastedMoney.add(then(s.itemId, s.qty, s.unitCents));
      } else if (e.type !== "stock.received") {
        x.expected += s.qty;
        x.expectedMoney.add(then(s.itemId, s.qty, s.unitCents));
      }
    }
  }

  const lines: UsageLine[] = [];
  const notInBoth: UsageReport["notInBoth"] = [];
  for (const [itemId, x] of acc) {
    const it = items.get(itemId);
    if (!it || !inGroup(it.kind, input.group)) continue;
    if (!seen.has(itemId)) {
      notInBoth.push({ itemId, name: it.name });
      continue;
    }
    const used = r4(x.opening + x.received - x.closing);
    const gap = r4(used - x.expected - x.wasted);
    const p = price(it.ingredient_id);
    const atClose = closingCents.get(itemId);
    lines.push({
      itemId,
      name: it.name,
      unit: it.unit,
      opening: r4(x.opening),
      received: r4(x.received),
      closing: r4(x.closing),
      used,
      expected: r4(x.expected),
      wasted: r4(x.wasted),
      gap,
      usedCents: signedValue(used, it.unit, p, atClose),
      expectedCents: x.expected === 0 ? 0 : x.expectedMoney.value,
      wastedCents: x.wasted === 0 ? 0 : x.wastedMoney.value,
      gapCents: signedValue(gap, it.unit, p, atClose),
      placesLeftOut: x.left,
    });
  }
  lines.sort((m, n) => Math.abs(n.gapCents ?? 0) - Math.abs(m.gapCents ?? 0) || m.name.localeCompare(n.name));
  const sum = (f: (l: UsageLine) => number | null) => lines.reduce((t, l) => t + (f(l) ?? 0), 0);
  const { counts: _a, items: _ai, notCounted: _an, site: _as, ...fromHead } = a;
  const { counts: _b, items: _bi, notCounted: _bn, site: _bs, ...toHead } = b;
  return {
    site: { id: site.id, name: site.name },
    from: fromHead,
    to: toHead,
    items: lines,
    notInBoth: notInBoth.sort((m, n) => m.name.localeCompare(n.name)),
    usedCents: sum((l) => l.usedCents),
    expectedCents: sum((l) => l.expectedCents),
    wastedCents: sum((l) => l.wastedCents),
    gapCents: sum((l) => l.gapCents),
    unpriced: lines.filter((l) => l.usedCents == null && l.used !== 0).length,
  };
}

export function usageTable(u: UsageReport): Report {
  return {
    columns: [
      ["item", "Item"],
      ["unit", "Unit"],
      ["opening", "First count"],
      ["received", "Came in"],
      ["closing", "Second count"],
      ["used", "Used"],
      ["expected", "Recipes and sales say"],
      ["wasted", "Thrown away"],
      ["gap", "Not accounted for"],
      ["usedValue", "Used value"],
      ["gapValue", "Not accounted for value"],
    ],
    rows: u.items.map((l) => ({
      item: l.name,
      unit: l.unit,
      opening: l.opening,
      received: l.received,
      closing: l.closing,
      used: l.used,
      expected: l.expected,
      wasted: l.wasted,
      gap: l.gap,
      usedValue: inMoney(l.usedCents),
      gapValue: inMoney(l.gapCents),
    })),
  };
}

// ---------------------------------------------------------------- waste

export interface WasteReport {
  site: { id: string; name: string };
  from: string;
  to: string;
  reasons: {
    reason: string;
    times: number;
    valueCents: number;
    items: { itemId: string; name: string; qty: number; unit: string; valueCents: number | null }[];
  }[];
  valueCents: number;
  unpriced: number;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const NO_REASON = "No reason given";

/** Stock thrown away between two business dates (both included), per reason and item. */
export async function wasteReport(
  scope: CompanyScope,
  input: { siteId?: string | null; from: string; to: string; group?: StockGroup | null },
): Promise<WasteReport> {
  if (!DATE.test(input.from)) throw new InputError("Choose the first day.", "from");
  if (!DATE.test(input.to)) throw new InputError("Choose the last day.", "to");
  if (input.from > input.to) throw new InputError("The first day must come before the last day.", "from");
  const site = await siteOf(scope, input.siteId);
  const items = await itemsOf(scope, site.id);
  const price = await loadPacks(scope);
  const events = await scope
    .selectFrom("events")
    .select(["payload"])
    .where("site_id", "=", site.id)
    .where("type", "=", "stock.wasted")
    .where("training", "=", 0)
    .where("business_date", ">=", input.from)
    .where("business_date", "<=", input.to)
    .execute();
  const byReason = new Map<string, { times: number; qty: Map<string, number>; money: Map<string, Money> }>();
  for (const e of events) {
    const p = JSON.parse(e.payload) as {
      reason?: string;
      moves?: { itemId: string; qty: number; unitCents?: number }[];
      short?: { itemId: string; qty: number; unitCents?: number }[];
    };
    // Only what belongs to the chosen group: a throw-away of something else is not counted here.
    const mine = [...(p.moves ?? []), ...(p.short ?? [])].filter((m) => {
      const it = items.get(m.itemId);
      return !it || inGroup(it.kind, input.group);
    });
    if (input.group && mine.length === 0) continue;
    const reason = p.reason || NO_REASON;
    let r = byReason.get(reason);
    if (!r) byReason.set(reason, (r = { times: 0, qty: new Map(), money: new Map() }));
    r.times++;
    for (const m of mine) {
      const it = items.get(m.itemId);
      r.qty.set(m.itemId, (r.qty.get(m.itemId) ?? 0) + m.qty);
      if (!it) continue;
      let money = r.money.get(m.itemId);
      if (!money) r.money.set(m.itemId, (money = new Money()));
      // Worth what it cost on the day it was thrown away.
      money.add(valueThen(m.qty, it.unit, m.unitCents, price(it.ingredient_id)));
    }
  }
  const unpriced = new Set<string>();
  const reasons: WasteReport["reasons"] = [...byReason]
    .map(([reason, r]) => {
      const lines = [...r.qty]
        .flatMap(([itemId, qty]) => {
          const it = items.get(itemId);
          if (!it) return [];
          const v = r.money.get(itemId)?.value ?? null;
          if (v == null) unpriced.add(itemId);
          return [{ itemId, name: it.name, qty: r4(qty), unit: it.unit, valueCents: v }];
        })
        .sort((m, n) => (n.valueCents ?? 0) - (m.valueCents ?? 0) || m.name.localeCompare(n.name));
      return { reason, times: r.times, valueCents: lines.reduce((t, l) => t + (l.valueCents ?? 0), 0), items: lines };
    })
    .sort((m, n) => n.valueCents - m.valueCents || m.reason.localeCompare(n.reason));
  return {
    site: { id: site.id, name: site.name },
    from: input.from,
    to: input.to,
    reasons,
    valueCents: reasons.reduce((t, r) => t + r.valueCents, 0),
    unpriced: unpriced.size,
  };
}

export function wasteTable(w: WasteReport): Report {
  return {
    columns: [
      ["reason", "Reason"],
      ["item", "Item"],
      ["qty", "Quantity"],
      ["unit", "Unit"],
      ["value", "Value"],
    ],
    rows: w.reasons.flatMap((r) =>
      r.items.map((i) => ({ reason: r.reason, item: i.name, qty: i.qty, unit: i.unit, value: inMoney(i.valueCents) })),
    ),
  };
}
