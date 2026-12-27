import { InputError, type CompanyScope } from "@foodcost/db";
import { HOLDING } from "./status.ts";
import { dayStart, freePerDay, freeUnits, MINUTE_MS, nextDay, type Claim } from "./availability.ts";

/*
 * Is it free, and the calendar of one item (ADR 0044, phase 1). `claimsOf` is the one place that says what takes an item out of
 * circulation: blocks, and the bookings that hold their items (phase 2).
 */
export const BLOCKS_MAX = 2000;
export const CALENDAR_DAYS_MAX = 62;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface Block {
  id: string;
  assetId: string;
  from: number;
  to: number;
  qty: number;
  reason: string | null;
  createdAt: number;
}
export interface BlockInput {
  from?: unknown;
  to?: unknown;
  qty?: unknown;
  reason?: unknown;
}

const time = (raw: unknown, field: string, what: string): number => {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 8.64e15)
    throw new InputError(`Give the ${what} as a time.`, field);
  return Math.trunc(raw);
};

export async function addBlock(
  scope: CompanyScope,
  assetId: string,
  input: BlockInput,
  by: { userId: string | null },
  now = Date.now(),
): Promise<string> {
  const asset = await scope
    .selectFrom("rental_assets")
    .select(["id", "quantity", "archived_at"])
    .where("id", "=", assetId)
    .executeTakeFirst();
  if (!asset) throw new InputError("That item is gone.");
  if (asset.archived_at !== null) throw new InputError("This item is archived. Restore it first.");
  const from = time(input.from, "from", "start");
  const to = time(input.to, "to", "end");
  if (to <= from) throw new InputError("The end must be after the start.", "to");
  const qty = input.qty === undefined ? Number(asset.quantity) : input.qty;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > Number(asset.quantity))
    throw new InputError(`Choose how many to hold out, from 1 to ${Number(asset.quantity)}.`, "qty");
  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== "string") throw new InputError("The reason must be text.", "reason");
    reason = input.reason.trim() || null;
    if (reason && reason.length > 200) throw new InputError("Keep the reason to 200 characters or fewer.", "reason");
  }
  const n = await scope
    .selectFrom("rental_blocks")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("asset_id", "=", assetId)
    .executeTakeFirst();
  if (Number(n?.n ?? 0) >= BLOCKS_MAX) throw new InputError(`An item can have up to ${BLOCKS_MAX} blocks. Remove old ones first.`);
  const id = crypto.randomUUID();
  await scope
    .insertInto("rental_blocks", { id, asset_id: assetId, from_at: from, to_at: to, qty, reason, created_by: by.userId, created_at: now })
    .execute();
  return id;
}

export async function removeBlock(scope: CompanyScope, id: string): Promise<void> {
  const b = await scope.selectFrom("rental_blocks").select("id").where("id", "=", id).executeTakeFirst();
  if (!b) throw new InputError("That block is gone.");
  await scope.deleteFrom("rental_blocks").where("id", "=", id).execute();
}

/** The blocks of an item, soonest first; `since` leaves out those that ended before it. */
export async function listBlocks(scope: CompanyScope, assetId: string, opts: { since?: number } = {}): Promise<Block[]> {
  let q = scope.selectFrom("rental_blocks").selectAll().where("asset_id", "=", assetId);
  if (opts.since !== undefined) q = q.where("to_at", ">", opts.since);
  const rows = await q.orderBy("from_at").limit(BLOCKS_MAX).execute();
  return rows.map((r) => ({
    id: r.id,
    assetId: r.asset_id,
    from: Number(r.from_at),
    to: Number(r.to_at),
    qty: Number(r.qty),
    reason: r.reason,
    createdAt: Number(r.created_at),
  }));
}

/** What takes each of the items out of circulation near `from`..`to`. The one place to add a new kind of claim. */
export async function claimsOf(
  scope: CompanyScope,
  ids: string[],
  from: number,
  to: number,
  marginMs: number,
  except?: string,
): Promise<Map<string, Claim[]>> {
  const out = new Map<string, Claim[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rows = await scope
    .selectFrom("rental_blocks")
    .select(["asset_id", "from_at", "to_at", "qty"])
    .where("asset_id", "in", ids)
    .where("from_at", "<", to + marginMs)
    .where("to_at", ">", from - marginMs)
    .execute();
  for (const r of rows) out.get(r.asset_id)?.push({ from: Number(r.from_at), to: Number(r.to_at), qty: Number(r.qty) });
  // A booking that holds its items claims them for its whole period; `except` is the booking being changed.
  let held = scope
    .selectFrom("rental_bookings")
    .select(["id", "from_at", "to_at"])
    .where("status", "in", [...HOLDING])
    .where("from_at", "<", to + marginMs)
    .where("to_at", ">", from - marginMs);
  if (except) held = held.where("id", "!=", except);
  const bookings = await held.execute();
  if (bookings.length) {
    const period = new Map(bookings.map((b) => [b.id, b]));
    const lines = await scope
      .selectFrom("rental_booking_lines")
      .select(["booking_id", "asset_id", "qty"])
      .where("booking_id", "in", [...period.keys()])
      .where("asset_id", "in", ids)
      .execute();
    for (const l of lines) {
      const b = period.get(l.booking_id)!;
      out.get(l.asset_id)?.push({ from: Number(b.from_at), to: Number(b.to_at), qty: Number(l.qty) });
    }
  }
  return out;
}

export interface Availability {
  assetId: string;
  name: string;
  category: string | null;
  kind: "single" | "quantity";
  siteId: string;
  total: number;
  free: number;
}

/** Every item with how many are free for the whole of the period. Items with fewer free than `qty` come last, marked by `free`. */
export async function checkAvailability(
  scope: CompanyScope,
  q: { from: number; to: number; siteId?: string | undefined; category?: string | undefined },
): Promise<Availability[]> {
  if (!(q.to > q.from)) throw new InputError("The end must be after the start.", "to");
  let sel = scope
    .selectFrom("rental_assets")
    .select(["id", "name", "category", "kind", "site_id", "quantity", "buffer_minutes"])
    .where("archived_at", "is", null);
  if (q.siteId) sel = sel.where("site_id", "=", q.siteId);
  if (q.category) sel = sel.where("category", "=", q.category);
  const assets = await sel.orderBy("name").execute();
  const margin = Math.max(0, ...assets.map((a) => Number(a.buffer_minutes))) * MINUTE_MS;
  const claims = await claimsOf(
    scope,
    assets.map((a) => a.id),
    q.from,
    q.to,
    margin,
  );
  return assets.map((a) => ({
    assetId: a.id,
    name: a.name,
    category: a.category,
    kind: a.kind,
    siteId: a.site_id,
    total: Number(a.quantity),
    free: freeUnits(Number(a.quantity), claims.get(a.id) ?? [], Number(a.buffer_minutes) * MINUTE_MS, q.from, q.to),
  }));
}

export interface CalendarDay {
  day: string;
  free: number;
}
export interface Calendar {
  assetId: string;
  total: number;
  timeZone: string;
  days: CalendarDay[];
}

/** The least number of units free on each day of `days` days from `from` (YYYY-MM-DD), on the wall clock of the item's place. */
export async function assetCalendar(scope: CompanyScope, assetId: string, from: string, days: number): Promise<Calendar> {
  if (typeof from !== "string" || !DAY.test(from) || Number.isNaN(Date.parse(from)))
    throw new InputError("Give the first day as a date.", "from");
  if (!Number.isInteger(days) || days < 1 || days > CALENDAR_DAYS_MAX)
    throw new InputError(`Show from 1 to ${CALENDAR_DAYS_MAX} days.`, "days");
  const a = await scope
    .selectFrom("rental_assets")
    .select(["id", "quantity", "buffer_minutes", "site_id"])
    .where("id", "=", assetId)
    .executeTakeFirst();
  if (!a) throw new InputError("That item is gone.");
  const site = await scope.selectFrom("sites").select("time_zone").where("id", "=", a.site_id).executeTakeFirst();
  const timeZone = site?.time_zone ?? "UTC";
  const list: { day: string; from: number; to: number }[] = [];
  let day = from;
  let start = dayStart(day, timeZone);
  for (let i = 0; i < days; i++) {
    const next = nextDay(day);
    const stop = dayStart(next, timeZone);
    list.push({ day, from: start, to: stop });
    day = next;
    start = stop;
  }
  const buffer = Number(a.buffer_minutes) * MINUTE_MS;
  const claims = (await claimsOf(scope, [assetId], list[0]!.from, list[list.length - 1]!.to, buffer)).get(assetId) ?? [];
  return { assetId, total: Number(a.quantity), timeZone, days: freePerDay(Number(a.quantity), claims, buffer, list) };
}
