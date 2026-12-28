import { businessDate, type CompanyScope } from "@foodcost/db";
import { convertQty, isUnit } from "@foodcost/costing";
import { InputError } from "@foodcost/kitchen";
import { siteOf } from "./stock.ts";

/**
 * Moving stock from one location to another (the dry store to the bar), the
 * company's reasons for throwing stock away, and the history of one item.
 * A move is one append-only event, stock.moved, whose moves say what left
 * one place (negative) and arrived in the other (positive).
 */

const round = (n: number) => Math.round(n * 10_000) / 10_000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MoveInput {
  itemId: string;
  fromLocationId: string;
  toLocationId: string;
  /** In `unit`, default the item's own unit. */
  qty: number;
  unit?: string | null;
  userId: string | null;
  deviceId?: string | null;
  note?: string | null;
  /** The sender's own id: sending it again does nothing. */
  eventId?: string | null;
}

export async function moveStock(
  scope: CompanyScope,
  input: MoveInput,
): Promise<{ eventId: string; duplicate: boolean; qty: number; unit: string }> {
  if (input.eventId != null && !ID.test(input.eventId)) throw new InputError("The event id is not valid.", "eventId");
  if (input.eventId) {
    await scope.lock(`event:${input.eventId}`);
    const seen = await scope.selectFrom("events").select(["type", "payload"]).where("id", "=", input.eventId).executeTakeFirst();
    if (seen && seen.type !== "stock.moved") throw new InputError("That id is already used for something else.", "eventId");
    if (seen) {
      const p = JSON.parse(seen.payload) as { qty: number; unit: string };
      return { eventId: input.eventId, duplicate: true, qty: p.qty, unit: p.unit };
    }
  }
  const item = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.id", "stock_items.site_id", "stock_items.unit", "ingredients.name"])
    .where("stock_items.id", "=", String(input.itemId ?? ""))
    .where("stock_items.archived_at", "is", null)
    .executeTakeFirst();
  if (!item) throw new InputError("That item is no longer kept track of.", "itemId");
  if (input.fromLocationId === input.toLocationId) throw new InputError("Choose two different locations.", "toLocationId");
  const locs = await scope
    .selectFrom("stock_locations")
    .select(["id", "name"])
    .where("site_id", "=", item.site_id)
    .where("archived_at", "is", null)
    .where("id", "in", [String(input.fromLocationId ?? ""), String(input.toLocationId ?? "")])
    .execute();
  const from = locs.find((l) => l.id === input.fromLocationId);
  const to = locs.find((l) => l.id === input.toLocationId);
  if (!from) throw new InputError("Choose where it comes from.", "fromLocationId");
  if (!to) throw new InputError("Choose where it goes.", "toLocationId");
  const unit = input.unit ?? item.unit;
  if (!isUnit(unit)) throw new InputError("Choose a unit from the list.", "unit");
  const n = Number(input.qty);
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) throw new InputError("The quantity is a number above 0.", "qty");
  const c = convertQty(n, unit, item.unit);
  if (c == null)
    throw new InputError(`${item.name} is counted in ${item.unit}; choose a unit like that.`, "unit", {
      key: "{{name}} is counted in {{unit}}; choose a unit like that.",
      values: { name: item.name, unit: item.unit },
    });
  const qty = round(c);

  await scope.lock(`stock-item:${item.id}`);
  let q = scope
    .selectFrom("stock_levels")
    .select(["id", "location_id", "qty"])
    .where("stock_item_id", "=", item.id)
    .where("location_id", "in", [from.id, to.id]);
  if (scope.kind === "postgres") q = q.forUpdate();
  const levels = await q.execute();
  const src = levels.find((l) => l.location_id === from.id);
  const dst = levels.find((l) => l.location_id === to.id);
  if (!src || src.qty < qty)
    throw new InputError(
      `Only ${round(src?.qty ?? 0)} ${item.unit} of ${item.name} is in ${from.name}. Count it there first if that's wrong.`,
      "qty",
      {
        key: "Only {{v1}} {{unit}} of {{name}} is in {{name2}}. Count it there first if that's wrong.",
        values: { v1: round(src?.qty ?? 0), unit: item.unit, name: item.name, name2: from.name },
      },
    );
  await scope
    .updateTable("stock_levels")
    .set({ qty: round(src.qty - qty) })
    .where("id", "=", src.id)
    .execute();
  if (dst)
    await scope
      .updateTable("stock_levels")
      .set({ qty: round(dst.qty + qty) })
      .where("id", "=", dst.id)
      .execute();
  else
    await scope
      .insertInto("stock_levels", {
        id: crypto.randomUUID(),
        stock_item_id: item.id,
        location_id: to.id,
        qty,
        counted_at: null,
        counted_by: null,
        estimated: 0,
      })
      .execute();

  const site = await siteOf(scope, item.site_id);
  const at = Date.now();
  const eventId = input.eventId ?? crypto.randomUUID();
  await scope
    .insertInto("events", {
      id: eventId,
      site_id: item.site_id,
      device_id: input.deviceId ?? null,
      device_seq: null,
      user_id: input.userId,
      type: "stock.moved",
      business_date: businessDate(at, site.time_zone, site.business_day_starts_minute),
      training: 0,
      payload: JSON.stringify({
        itemId: item.id,
        qty,
        unit: item.unit,
        from: from.id,
        to: to.id,
        note: input.note ? String(input.note).slice(0, 500) : undefined,
        moves: [
          { itemId: item.id, locationId: from.id, qty: -qty, unit: item.unit },
          { itemId: item.id, locationId: to.id, qty, unit: item.unit },
        ],
      }),
      at,
      recorded_at: at,
    })
    .execute();
  return { eventId, duplicate: false, qty, unit: item.unit };
}

/* ---------------- waste reasons ---------------- */

const REASONS_KEY = "stock.wasteReasons";
export const DEFAULT_WASTE_REASONS = ["Expired", "Spoiled", "Dropped or broken", "Staff meal", "Sent back by a guest", "Other"];

/** What the first default reason was called before it became "Expired": a screen or queued count made earlier may still send it. */
export const OLD_EXPIRED_REASON = "Past its date";

/** The reasons offered when stock is thrown away, in the company's order. */
export async function wasteReasons(scope: CompanyScope): Promise<string[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", REASONS_KEY).executeTakeFirst();
  if (!row) return DEFAULT_WASTE_REASONS;
  try {
    const v = JSON.parse(row.value);
    return Array.isArray(v) && v.length ? v.map(String) : DEFAULT_WASTE_REASONS;
  } catch {
    return DEFAULT_WASTE_REASONS;
  }
}

export async function setWasteReasons(scope: CompanyScope, input: unknown, now = Date.now()): Promise<string[]> {
  if (!Array.isArray(input)) throw new InputError("Send a list of reasons.", "reasons");
  const list: string[] = [];
  for (const r of input) {
    const t = String(r ?? "")
      .trim()
      .replace(/\s+/g, " ");
    if (!t) continue;
    if (t.length > 40) throw new InputError("Keep each reason under 40 characters.", "reasons");
    if (!list.some((x) => x.toLowerCase() === t.toLowerCase())) list.push(t);
  }
  if (!list.length || list.length > 20) throw new InputError("Give from 1 to 20 reasons.", "reasons");
  const value = JSON.stringify(list);
  await scope
    .insertInto("company_settings", { key: REASONS_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return list;
}

/* ---------------- one item's history ---------------- */

export type HistoryKind = "counted" | "received" | "moved" | "wasted" | "made" | "sold";
const TYPE_KIND: Record<string, HistoryKind> = {
  "stock.counted": "counted",
  "stock.received": "received",
  "stock.moved": "moved",
  "stock.transferred": "moved",
  "stock.wasted": "wasted",
  "production.made": "made",
  "sale.recorded": "sold",
};

export interface HistoryEntry {
  eventId: string;
  at: number;
  kind: HistoryKind;
  userId: string | null;
  /** Change per location (negative: taken out). For a count: the counted amount replaces the level. */
  changes: { locationId: string; qty: number }[];
  /** counted: what was found, and what the app had before. */
  counted?: number;
  before?: number | null;
  stocktakeId?: string;
  reason?: string;
  note?: string;
  /** The recipe, dish or delivery behind it, when there is one. */
  recipeId?: string;
  menuItemId?: string;
  /** It arrived after a later count of the place, which had already seen it: the figure was left alone. */
  late?: true;
}

/**
 * What happened to one item, newest first: counts, deliveries, moves, waste,
 * and what recipes made and dishes sold took. Amounts only, never money.
 * Looks through the site's latest `scan` stock events (default 2000).
 */
export async function itemHistory(
  scope: CompanyScope,
  itemId: string,
  opts: { limit?: number; scan?: number } = {},
): Promise<HistoryEntry[]> {
  const item = await scope.selectFrom("stock_items").select(["id", "site_id"]).where("id", "=", itemId).executeTakeFirst();
  if (!item) throw new InputError("That item is no longer kept track of.", "itemId");
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await scope
    .selectFrom("events")
    .select(["id", "type", "user_id", "payload", "at", "training"])
    .where("site_id", "=", item.site_id)
    .where("type", "in", Object.keys(TYPE_KIND))
    .where("training", "=", 0)
    .orderBy("at", "desc")
    .orderBy("recorded_at", "desc")
    .limit(Math.min(opts.scan ?? 2000, 10_000))
    .execute();
  const out: HistoryEntry[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const p = JSON.parse(r.payload) as {
      itemId?: string;
      locationId?: string;
      after?: number;
      counted?: number;
      before?: number | null;
      stocktakeId?: string;
      moves?: { itemId: string; locationId: string; qty: number; late?: boolean }[];
      reason?: string;
      note?: string;
      recipeId?: string;
      menuItemId?: string;
    };
    const kind = TYPE_KIND[r.type]!;
    let changes: HistoryEntry["changes"];
    let late = false;
    if (kind === "counted") {
      if (p.itemId !== item.id) continue;
      changes = [{ locationId: p.locationId!, qty: p.after! }];
    } else {
      const sign = kind === "received" || kind === "moved" ? 1 : -1;
      const mine = (p.moves ?? []).filter((m) => m.itemId === item.id);
      changes = mine.map((m) => ({ locationId: m.locationId, qty: sign * m.qty }));
      if (!changes.length) continue;
      late = mine.every((m) => m.late);
    }
    out.push({
      eventId: r.id,
      at: r.at,
      kind,
      userId: r.user_id,
      changes,
      ...(kind === "counted"
        ? { counted: p.counted ?? p.after!, before: p.before ?? null, ...(p.stocktakeId ? { stocktakeId: p.stocktakeId } : {}) }
        : {}),
      ...(p.reason ? { reason: p.reason } : {}),
      ...(p.note ? { note: p.note } : {}),
      ...(p.recipeId ? { recipeId: p.recipeId } : {}),
      ...(p.menuItemId ? { menuItemId: p.menuItemId } : {}),
      ...(late ? { late: true as const } : {}),
    });
  }
  return out;
}
