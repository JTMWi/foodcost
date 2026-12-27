import { businessDate, type CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import { getStock, loadPacks, siteOf, valueThen } from "./stock.ts";

/**
 * Stocktakes: counting a whole site in one walk (ADR 0009). A stocktake is
 * not a table of its own: starting, finishing and cancelling it are events,
 * the event id of the start is the stocktake's id, and each count during it
 * names it (stock.counted with `stocktakeId`). So a stocktake is as
 * permanent as the counts in it, and it is in every backup with them.
 *
 * Only one stocktake is open per site at a time. Stock may keep moving while
 * it runs: each count is the truth at the moment it was made.
 */

export const STOCKTAKE_EVENT = { started: "stocktake.started", finished: "stocktake.finished", cancelled: "stocktake.cancelled" } as const;

export interface StocktakeHead {
  id: string;
  siteId: string;
  startedAt: number;
  startedBy: string | null;
  note: string | null;
  status: "open" | "finished" | "cancelled";
  /** When it was finished or cancelled. */
  endedAt: number | null;
  endedBy: string | null;
}

export interface StocktakeView extends StocktakeHead {
  site: { id: string; name: string };
  /** Places to count: every item in every location where it is kept. */
  places: number;
  counted: number;
  /** The latest count of each place in this stocktake. */
  counts: {
    itemId: string;
    locationId: string;
    qty: number;
    packs: number | null;
    /** The share of an open pack counted by eye, when it was; the count is then an estimate. */
    open: number | null;
    estimated: boolean;
    at: number;
    by: string | null;
  }[];
  /** Items counted in this stocktake: what the app expected, what was found and the difference. */
  items: {
    itemId: string;
    name: string;
    unit: string;
    expected: number;
    found: number;
    difference: number;
    /** At least one place was counted by eye (an open bottle or keg): the found amount is partly a guess. */
    estimated?: boolean;
    /** Only with `withValue`; null without a usable price. At the price when it was counted. */
    foundCents?: number | null;
    differenceCents?: number | null;
    /** Only with `withValue`: the price of one unit when it was counted (not kept on older counts). */
    unitCents?: number | null;
  }[];
  /** Places not counted yet. */
  notCounted: { itemId: string; name: string; locationId: string; location: string }[];
  /** Only with `withValue`: the whole site's stock now at today's prices, and the sum of the differences. */
  valueCents?: number;
  differenceCents?: number;
  unpriced?: number;
}

type Row = { id: string; site_id: string | null; type: string; user_id: string | null; payload: string; at: number; recorded_at: number };

async function heads(scope: CompanyScope, siteId: string, opts: { id?: string; limit?: number } = {}): Promise<StocktakeHead[]> {
  let q = scope
    .selectFrom("events")
    .select(["id", "site_id", "type", "user_id", "payload", "at", "recorded_at"])
    .where("site_id", "=", siteId)
    .where("type", "=", STOCKTAKE_EVENT.started)
    .orderBy("recorded_at", "desc")
    .orderBy("id");
  if (opts.id) q = q.where("id", "=", opts.id);
  const started = (await q.limit(opts.limit ?? 20).execute()) as Row[];
  if (!started.length) return [];
  const since = Math.min(...started.map((r) => r.recorded_at));
  const ends = (await scope
    .selectFrom("events")
    .select(["id", "site_id", "type", "user_id", "payload", "at", "recorded_at"])
    .where("site_id", "=", siteId)
    .where("type", "in", [STOCKTAKE_EVENT.finished, STOCKTAKE_EVENT.cancelled])
    .where("recorded_at", ">=", since)
    .execute()) as Row[];
  const endOf = new Map(ends.map((e) => [(JSON.parse(e.payload) as { stocktakeId: string }).stocktakeId, e]));
  return started.map((r) => {
    const end = endOf.get(r.id);
    const p = JSON.parse(r.payload) as { note?: string };
    return {
      id: r.id,
      siteId: siteId,
      startedAt: r.at,
      startedBy: r.user_id,
      note: p.note ?? null,
      status: !end ? "open" : end.type === STOCKTAKE_EVENT.finished ? "finished" : "cancelled",
      endedAt: end?.at ?? null,
      endedBy: end?.user_id ?? null,
    };
  });
}

/** Recent stocktakes at a site, newest first. */
export async function listStocktakes(scope: CompanyScope, opts: { siteId?: string | null; limit?: number } = {}): Promise<StocktakeHead[]> {
  const site = await siteOf(scope, opts.siteId);
  return heads(scope, site.id, { limit: Math.min(Math.max(opts.limit ?? 20, 1), 100) });
}

/** The stocktake running at a site, if any. */
export async function openStocktake(scope: CompanyScope, opts: { siteId?: string | null } = {}): Promise<StocktakeHead | null> {
  const site = await siteOf(scope, opts.siteId);
  const [latest] = await heads(scope, site.id, { limit: 1 });
  return latest?.status === "open" ? latest : null;
}

async function writeEvent(
  scope: CompanyScope,
  site: Awaited<ReturnType<typeof siteOf>>,
  type: string,
  userId: string | null,
  payload: object,
  deviceId: string | null,
  id = crypto.randomUUID(),
) {
  const at = Date.now();
  await scope
    .insertInto("events", {
      id,
      site_id: site.id,
      device_id: deviceId,
      device_seq: null,
      user_id: userId,
      type,
      business_date: businessDate(at, site.time_zone, site.business_day_starts_minute),
      training: 0,
      payload: JSON.stringify(payload),
      at,
      recorded_at: at,
    })
    .execute();
  return id;
}

/** Starts a stocktake, or returns the one already running at that site. */
export async function startStocktake(
  scope: CompanyScope,
  input: { siteId?: string | null; userId: string | null; deviceId?: string | null; note?: string | null },
): Promise<{ stocktake: StocktakeHead; alreadyOpen: boolean }> {
  const site = await siteOf(scope, input.siteId);
  // Two people pressing Start at once get the same stocktake.
  await scope.lock(`stocktake:${site.id}`);
  const running = await openStocktake(scope, { siteId: site.id });
  if (running) return { stocktake: running, alreadyOpen: true };
  const locations = await scope
    .selectFrom("stock_locations")
    .select("id")
    .where("site_id", "=", site.id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!locations) throw new InputError("Add a stock location first.");
  const note = input.note == null ? "" : String(input.note).trim().slice(0, 200);
  const id = await writeEvent(scope, site, STOCKTAKE_EVENT.started, input.userId, note ? { note } : {}, input.deviceId ?? null);
  const [head] = await heads(scope, site.id, { id });
  return { stocktake: head!, alreadyOpen: false };
}

async function end(
  scope: CompanyScope,
  kind: "finished" | "cancelled",
  input: { id: string; userId: string | null; deviceId?: string | null },
) {
  const row = await scope
    .selectFrom("events")
    .select("site_id")
    .where("id", "=", input.id)
    .where("type", "=", STOCKTAKE_EVENT.started)
    .executeTakeFirst();
  if (!row?.site_id) throw new InputError("That stocktake doesn't exist.");
  const site = await siteOf(scope, row.site_id);
  await scope.lock(`stocktake:${site.id}`);
  const [head] = await heads(scope, site.id, { id: input.id });
  if (!head) throw new InputError("That stocktake doesn't exist.");
  if (head.status !== "open")
    throw new InputError(head.status === "finished" ? "This stocktake is already finished." : "This stocktake was cancelled.");
  await writeEvent(scope, site, STOCKTAKE_EVENT[kind], input.userId, { stocktakeId: head.id }, input.deviceId ?? null);
}

/** Ends a stocktake. Places not counted keep the level they had. */
export async function finishStocktake(scope: CompanyScope, input: { id: string; userId: string | null; deviceId?: string | null }) {
  await end(scope, "finished", input);
}

/** Stops a stocktake without finishing it. The counts made stay: each was true when it was made. */
export async function cancelStocktake(scope: CompanyScope, input: { id: string; userId: string | null; deviceId?: string | null }) {
  await end(scope, "cancelled", input);
}

/** One stocktake: progress, the latest count of each place, and the differences per item. */
export async function getStocktake(scope: CompanyScope, id: string, opts: { withValue?: boolean } = {}): Promise<StocktakeView> {
  const row = await scope
    .selectFrom("events")
    .select(["site_id", "recorded_at"])
    .where("id", "=", id)
    .where("type", "=", STOCKTAKE_EVENT.started)
    .executeTakeFirst();
  if (!row?.site_id) throw new InputError("That stocktake doesn't exist.");
  const [head] = await heads(scope, row.site_id, { id });
  const stock = await getStock(scope, { siteId: row.site_id, withValue: opts.withValue });
  // Counts that name this stocktake are recorded after it started (also the ones sent late).
  const events = (await scope
    .selectFrom("events")
    .select(["id", "site_id", "type", "user_id", "payload", "at", "recorded_at"])
    .where("site_id", "=", row.site_id)
    .where("type", "=", "stock.counted")
    .where("recorded_at", ">=", row.recorded_at)
    .orderBy("at")
    .orderBy("recorded_at")
    .execute()) as Row[];
  type Count = {
    itemId: string;
    locationId: string;
    before: number | null;
    counted?: number;
    after: number;
    packs?: number;
    open?: number;
    estimated?: boolean;
    unitCents?: number;
    stocktakeId?: string;
  };
  const first = new Map<string, Count>();
  const latest = new Map<string, { c: Count; at: number; by: string | null }>();
  for (const e of events) {
    const c = JSON.parse(e.payload) as Count;
    if (c.stocktakeId !== id) continue;
    const key = `${c.itemId}|${c.locationId}`;
    if (!first.has(key)) first.set(key, c);
    latest.set(key, { c, at: e.at, by: e.user_id });
  }

  const prices = opts.withValue ? await loadPacks(scope) : null;
  const items: StocktakeView["items"] = [];
  const notCounted: StocktakeView["notCounted"] = [];
  const locName = new Map(stock.locations.map((l) => [l.id, l.name]));
  let places = 0;
  for (const it of stock.items) {
    let expected = 0;
    let found = 0;
    let any = false;
    let guessed = false;
    let unitCents: number | null = null;
    for (const locationId of Object.keys(it.levels)) {
      places++;
      const key = `${it.id}|${locationId}`;
      const last = latest.get(key);
      if (!last) {
        notCounted.push({ itemId: it.id, name: it.name, locationId, location: locName.get(locationId) ?? "" });
        continue;
      }
      any = true;
      expected += first.get(key)!.before ?? 0;
      found += last.c.counted ?? last.c.after;
      if (last.c.estimated) guessed = true;
      if (last.c.unitCents != null) unitCents = last.c.unitCents;
    }
    if (!any) continue;
    const r = (n: number) => Math.round(n * 10_000) / 10_000;
    const line: StocktakeView["items"][number] = {
      itemId: it.id,
      name: it.name,
      unit: it.unit,
      expected: r(expected),
      found: r(found),
      difference: r(found - expected),
      ...(guessed ? { estimated: true } : {}),
    };
    if (prices) {
      // A stocktake's money stays what it was on the day: the price kept on the count, today's for older counts.
      const p = prices(it.ingredientId);
      line.unitCents = unitCents;
      line.foundCents = valueThen(line.found, it.unit, unitCents, p);
      const d = valueThen(Math.abs(line.difference), it.unit, unitCents, p);
      line.differenceCents = d == null ? null : Math.sign(line.difference) * d;
    }
    items.push(line);
  }
  const view: StocktakeView = {
    ...head!,
    site: stock.site,
    places,
    counted: places - notCounted.length,
    counts: [...latest.values()].map(({ c, at, by }) => ({
      itemId: c.itemId,
      locationId: c.locationId,
      qty: c.counted ?? c.after,
      packs: c.packs ?? null,
      open: c.open ?? null,
      estimated: c.estimated === true,
      at,
      by,
    })),
    items,
    notCounted,
  };
  if (opts.withValue) {
    view.valueCents = stock.valueCents;
    view.unpriced = stock.unpriced;
    view.differenceCents = Math.round(items.reduce((t, i) => t + (i.differenceCents ?? 0), 0));
  }
  return view;
}
