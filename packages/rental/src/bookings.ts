import { InputError, type CompanyScope } from "@foodcost/db";
import { dayStart, freeUnits, MINUTE_MS, nextDay } from "./availability.ts";
import type { Rate } from "./assets.ts";
import { claimsOf } from "./check.ts";
import { coversWeekend, priceForPeriod } from "./pricing.ts";
import { BOOKING_STATUSES, HOLDING, type BookingStatus } from "./status.ts";

/*
 * Bookings (ADR 0044, phase 2): staff take a rental for a customer, a place, a period and some items. The price of a line is worked
 * out from the item's rate card for the length of the period (`priceForPeriod`), times how many; someone with `rental price` may type
 * the price of a line instead, and a delivery fee. A booking that holds its items (request, confirmed) is refused when any item
 * has too few free for the period, the buffer after the booking counted, and the check is `claimsOf` like the blocks. Nothing is
 * invoiced or paid here: the total is the figure phase 4 bills.
 */
export const BOOKING_DELIVERIES = ["pickup", "delivery"] as const;
export type BookingDelivery = (typeof BOOKING_DELIVERIES)[number];
export const BOOKING_LINES_MAX = 50;
export const BOOKING_DAYS_MAX = 366;
export const BOOKINGS_MAX = 100_000;
const QTY_MAX = 100_000;

export interface BookingLineInput {
  assetId?: unknown;
  qty?: unknown;
  /** The whole price of the line in cents, typed instead of the rate card's. Needs `rental price`. */
  priceCents?: unknown;
}
export interface BookingInput {
  customerId?: unknown;
  siteId?: unknown;
  from?: unknown;
  to?: unknown;
  status?: unknown;
  delivery?: unknown;
  deliveryFeeCents?: unknown;
  note?: unknown;
  lines?: unknown;
}
export interface BookingLine {
  id: string;
  assetId: string;
  assetName: string;
  qty: number;
  /** Money only for a reader who may see it. */
  priceCents?: number;
  typed?: boolean;
}
export interface BookingSummary {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  siteId: string;
  from: number;
  to: number;
  status: BookingStatus;
  delivery: BookingDelivery;
  items: number;
  totalCents?: number;
  updatedAt: number;
}
export interface Booking extends BookingSummary {
  note: string | null;
  deliveryFeeCents?: number;
  lines: BookingLine[];
  createdAt: number;
}

export const numberLabel = (year: number, n: number) => `RB${year}-${String(n).padStart(4, "0")}`;

const time = (raw: unknown, field: string, what: string): number => {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 8.64e15)
    throw new InputError(`Give the ${what} as a time.`, field);
  return Math.trunc(raw);
};
const cents = (raw: unknown, field: string, what: string): number => {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 1_000_000_000)
    throw new InputError(`Give the ${what} in whole cents.`, field);
  return raw;
};

type Parsed = { assetId: string; qty: number; priceCents: number | null };

function parseLines(raw: unknown): Parsed[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new InputError("Add at least one item.", "lines");
  if (raw.length > BOOKING_LINES_MAX) throw new InputError(`A booking can have up to ${BOOKING_LINES_MAX} items.`, "lines");
  const seen = new Set<string>();
  return raw.map((l: BookingLineInput) => {
    if (!l || typeof l !== "object") throw new InputError("Each item needs an item and a number.", "lines");
    if (typeof l.assetId !== "string" || !l.assetId) throw new InputError("Choose the item.", "lines");
    if (seen.has(l.assetId)) throw new InputError("An item is listed twice. Raise its number instead.", "lines");
    seen.add(l.assetId);
    if (typeof l.qty !== "number" || !Number.isInteger(l.qty) || l.qty < 1 || l.qty > QTY_MAX)
      throw new InputError("Choose how many, at least 1.", "lines");
    const priceCents = l.priceCents === undefined || l.priceCents === null ? null : cents(l.priceCents, "lines", "price");
    return { assetId: l.assetId, qty: l.qty, priceCents };
  });
}

/** Throws unless every line has enough free for the period. `except` is the booking being changed (it does not clash with itself). */
async function requireFree(
  scope: CompanyScope,
  lines: Parsed[],
  assets: Map<string, { name: string; quantity: number; buffer: number }>,
  from: number,
  to: number,
  except?: string,
) {
  const ids = lines.map((l) => l.assetId);
  const margin = Math.max(0, ...ids.map((i) => assets.get(i)!.buffer)) * MINUTE_MS;
  const claims = await claimsOf(scope, ids, from, to, margin, except);
  for (const l of lines) {
    const a = assets.get(l.assetId)!;
    const free = freeUnits(a.quantity, claims.get(l.assetId) ?? [], a.buffer * MINUTE_MS, from, to);
    if (free < l.qty)
      throw new InputError(
        free === 0
          ? `${a.name} is not free for those dates.`
          : `Only ${free} of ${a.name} ${free === 1 ? "is" : "are"} free for those dates, and you asked for ${l.qty}.`,
        "lines",
      );
  }
}

export async function saveBooking(
  scope: CompanyScope,
  input: BookingInput,
  opts: { mayPrice: boolean },
  by: { userId: string | null },
  id?: string,
  now = Date.now(),
): Promise<string> {
  const existing = id ? await scope.selectFrom("rental_bookings").selectAll().where("id", "=", id).executeTakeFirst() : undefined;
  if (id && !existing) throw new InputError("That booking is gone.");
  if (existing && existing.status !== "request" && existing.status !== "confirmed")
    throw new InputError("This booking can no longer be changed.");

  if (typeof input.customerId !== "string" || !input.customerId) throw new InputError("Choose the customer.", "customerId");
  const customer = await scope
    .selectFrom("rental_customers")
    .select(["id", "archived_at"])
    .where("id", "=", input.customerId)
    .executeTakeFirst();
  if (!customer) throw new InputError("That customer is gone.", "customerId");
  if (customer.archived_at !== null && customer.id !== existing?.customer_id)
    throw new InputError("This customer is archived.", "customerId");
  if (typeof input.siteId !== "string" || !input.siteId) throw new InputError("Choose the place the items are picked up from.", "siteId");
  const site = await scope.selectFrom("sites").select(["id", "time_zone"]).where("id", "=", input.siteId).executeTakeFirst();
  if (!site) throw new InputError("That place is gone.", "siteId");

  const from = time(input.from, "from", "start");
  const to = time(input.to, "to", "end");
  if (to <= from) throw new InputError("The end must be after the start.", "to");
  if (to - from > BOOKING_DAYS_MAX * 24 * 60 * MINUTE_MS) throw new InputError(`A booking can last up to ${BOOKING_DAYS_MAX} days.`, "to");

  const status = input.status === undefined ? (existing?.status ?? "request") : input.status;
  if (status !== "request" && status !== "confirmed") throw new InputError("Choose request or confirmed.", "status");
  const delivery = input.delivery === undefined ? (existing?.delivery ?? "pickup") : input.delivery;
  if (delivery !== "pickup" && delivery !== "delivery") throw new InputError("Choose pick-up or delivery.", "delivery");
  let note: string | null = existing?.note ?? null;
  if (input.note !== undefined) {
    if (input.note !== null && typeof input.note !== "string") throw new InputError("The note must be text.", "note");
    note = typeof input.note === "string" ? input.note.trim() || null : null;
    if (note && note.length > 1000) throw new InputError("Keep the note to 1000 characters or fewer.", "note");
  }
  const feeAsked = input.deliveryFeeCents === undefined ? undefined : cents(input.deliveryFeeCents, "deliveryFeeCents", "delivery fee");
  const fee = feeAsked ?? Number(existing?.delivery_fee_cents ?? 0);
  if (!opts.mayPrice && feeAsked !== undefined && feeAsked !== Number(existing?.delivery_fee_cents ?? 0))
    throw new InputError("Only someone who may change prices can set the delivery fee.", "deliveryFeeCents");

  const lines = parseLines(input.lines);
  if (!opts.mayPrice && lines.some((l) => l.priceCents !== null))
    throw new InputError("Only someone who may change prices can type a price.", "lines");

  const assetRows = await scope
    .selectFrom("rental_assets")
    .select(["id", "name", "site_id", "quantity", "buffer_minutes", "archived_at"])
    .where(
      "id",
      "in",
      lines.map((l) => l.assetId),
    )
    .execute();
  const assets = new Map(
    assetRows.map((a) => [
      a.id,
      { name: a.name, quantity: Number(a.quantity), buffer: Number(a.buffer_minutes), site: a.site_id, archived: a.archived_at !== null },
    ]),
  );
  for (const l of lines) {
    const a = assets.get(l.assetId);
    if (!a) throw new InputError("An item on the booking is gone.", "lines");
    if (a.archived) throw new InputError(`${a.name} is archived. Restore it or take it off the booking.`, "lines");
    if (a.site !== input.siteId) throw new InputError(`${a.name} is kept at another place.`, "lines");
  }
  await requireFree(scope, lines, assets, from, to, id);

  // Price each line: a typed price, the one the line already had when nothing changed, or the rate card.
  const old = new Map(
    id
      ? (await scope.selectFrom("rental_booking_lines").selectAll().where("booking_id", "=", id).execute()).map((l) => [l.asset_id, l])
      : [],
  );
  const same = existing !== undefined && Number(existing.from_at) === from && Number(existing.to_at) === to;
  const rates = await scope
    .selectFrom("rental_rates")
    .selectAll()
    .where(
      "asset_id",
      "in",
      lines.map((l) => l.assetId),
    )
    .execute();
  const weekend = coversWeekend(from, to, site.time_zone ?? "UTC");
  const minutes = (to - from) / MINUTE_MS;
  const priced = lines.map((l) => {
    const before = old.get(l.assetId);
    if (l.priceCents !== null) return { ...l, price: l.priceCents, typed: 1 };
    if (before && Number(before.typed) === 1 && same && Number(before.qty) === l.qty)
      return { ...l, price: Number(before.price_cents), typed: 1 };
    const card: Rate[] = rates
      .filter((r) => r.asset_id === l.assetId)
      .map((r) => ({ per: r.per, priceCents: Number(r.price_cents), minPeriods: Number(r.min_periods) }));
    const one = priceForPeriod(card, minutes, { coversWeekend: weekend });
    if (one === null)
      throw new InputError(
        `${assets.get(l.assetId)!.name} has no rate for that length of time. Add a rate to the item${opts.mayPrice ? " or type a price" : ""}.`,
        "lines",
      );
    return { ...l, price: one * l.qty, typed: 0 };
  });
  const total = priced.reduce((sum, l) => sum + l.price, 0) + fee;
  if (total > 2_000_000_000) throw new InputError("That total is too large.", "lines");

  let bookingId = id;
  if (!bookingId) {
    const n = await scope
      .selectFrom("rental_bookings")
      .select((eb) => eb.fn.countAll().as("n"))
      .executeTakeFirst();
    if (Number(n?.n ?? 0) >= BOOKINGS_MAX) throw new InputError("There are too many bookings. Remove cancelled ones first.");
    const year = new Date(now).getUTCFullYear();
    const last = await scope
      .selectFrom("rental_bookings")
      .select((eb) => eb.fn.max("number").as("m"))
      .where("year", "=", year)
      .executeTakeFirst();
    bookingId = crypto.randomUUID();
    await scope
      .insertInto("rental_bookings", {
        id: bookingId,
        year,
        number: Number(last?.m ?? 0) + 1,
        customer_id: input.customerId,
        site_id: input.siteId,
        from_at: from,
        to_at: to,
        status,
        delivery,
        delivery_fee_cents: fee,
        total_cents: total,
        note,
        created_by: by.userId,
        created_at: now,
        updated_at: now,
      })
      .execute();
  } else {
    await scope
      .updateTable("rental_bookings")
      .set({
        customer_id: input.customerId,
        site_id: input.siteId,
        from_at: from,
        to_at: to,
        status,
        delivery,
        delivery_fee_cents: fee,
        total_cents: total,
        note,
        updated_at: now,
      })
      .where("id", "=", bookingId)
      .execute();
    await scope.deleteFrom("rental_booking_lines").where("booking_id", "=", bookingId).execute();
  }
  for (const l of priced)
    await scope
      .insertInto("rental_booking_lines", {
        id: crypto.randomUUID(),
        booking_id: bookingId,
        asset_id: l.assetId,
        qty: l.qty,
        price_cents: l.price,
        typed: l.typed,
      })
      .execute();
  return bookingId;
}

type Row = {
  id: string;
  year: number;
  number: number;
  customer_id: string;
  site_id: string;
  from_at: number;
  to_at: number;
  status: BookingStatus;
  delivery: BookingDelivery;
  delivery_fee_cents: number;
  total_cents: number;
  note: string | null;
  created_at: number;
  updated_at: number;
};

const summaryOf = (r: Row, customerName: string, items: number, withMoney: boolean): BookingSummary => ({
  id: r.id,
  number: numberLabel(Number(r.year), Number(r.number)),
  customerId: r.customer_id,
  customerName,
  siteId: r.site_id,
  from: Number(r.from_at),
  to: Number(r.to_at),
  status: r.status,
  delivery: r.delivery,
  items,
  updatedAt: Number(r.updated_at),
  ...(withMoney ? { totalCents: Number(r.total_cents) } : {}),
});

/** Bookings, soonest start first. `from`/`to` keep those that overlap that window; money only with `withMoney`. */
export async function listBookings(
  scope: CompanyScope,
  opts: {
    status?: string | undefined;
    from?: number | undefined;
    to?: number | undefined;
    customerId?: string | undefined;
    siteId?: string | undefined;
    withMoney: boolean;
    limit?: number;
  },
): Promise<BookingSummary[]> {
  let q = scope.selectFrom("rental_bookings").selectAll();
  if (opts.status) {
    if (!(BOOKING_STATUSES as readonly string[]).includes(opts.status)) throw new InputError("That is not a booking state.", "status");
    q = q.where("status", "=", opts.status as BookingStatus);
  }
  if (opts.customerId) q = q.where("customer_id", "=", opts.customerId);
  if (opts.siteId) q = q.where("site_id", "=", opts.siteId);
  if (opts.from !== undefined) q = q.where("to_at", ">", opts.from);
  if (opts.to !== undefined) q = q.where("from_at", "<", opts.to);
  const rows = (await q
    .orderBy("from_at")
    .orderBy("id")
    .limit(Math.min(opts.limit ?? 200, 500))
    .execute()) as Row[];
  if (!rows.length) return [];
  const names = new Map(
    (
      await scope
        .selectFrom("rental_customers")
        .select(["id", "name"])
        .where("id", "in", [...new Set(rows.map((r) => r.customer_id))])
        .execute()
    ).map((c) => [c.id, c.name]),
  );
  const counts = new Map<string, number>();
  for (const l of await scope
    .selectFrom("rental_booking_lines")
    .select(["booking_id"])
    .where(
      "booking_id",
      "in",
      rows.map((r) => r.id),
    )
    .execute())
    counts.set(l.booking_id, (counts.get(l.booking_id) ?? 0) + 1);
  return rows.map((r) => summaryOf(r, names.get(r.customer_id) ?? "", counts.get(r.id) ?? 0, opts.withMoney));
}

export async function getBooking(scope: CompanyScope, id: string, opts: { withMoney: boolean }): Promise<Booking> {
  const r = (await scope.selectFrom("rental_bookings").selectAll().where("id", "=", id).executeTakeFirst()) as Row | undefined;
  if (!r) throw new InputError("That booking is gone.");
  const customer = await scope.selectFrom("rental_customers").select("name").where("id", "=", r.customer_id).executeTakeFirst();
  const lines = await scope
    .selectFrom("rental_booking_lines")
    .innerJoin("rental_assets", "rental_assets.id", "rental_booking_lines.asset_id")
    .select([
      "rental_booking_lines.id as id",
      "rental_booking_lines.asset_id as asset_id",
      "rental_assets.name as name",
      "rental_booking_lines.qty as qty",
      "rental_booking_lines.price_cents as price",
      "rental_booking_lines.typed as typed",
    ])
    .where("rental_booking_lines.booking_id", "=", id)
    .orderBy("rental_assets.name")
    .execute();
  return {
    ...summaryOf(r, customer?.name ?? "", lines.length, opts.withMoney),
    note: r.note,
    createdAt: Number(r.created_at),
    ...(opts.withMoney ? { deliveryFeeCents: Number(r.delivery_fee_cents) } : {}),
    lines: lines.map((l) => ({
      id: l.id,
      assetId: l.asset_id,
      assetName: l.name,
      qty: Number(l.qty),
      ...(opts.withMoney ? { priceCents: Number(l.price), typed: Number(l.typed) === 1 } : {}),
    })),
  };
}

/** Confirm, cancel or reopen a booking. Reopening checks that the items are still free. */
export async function setBookingStatus(scope: CompanyScope, id: string, status: unknown, now = Date.now()): Promise<void> {
  if (status !== "request" && status !== "confirmed" && status !== "cancelled")
    throw new InputError("Choose request, confirmed or cancelled.", "status");
  const r = await scope.selectFrom("rental_bookings").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That booking is gone.");
  if (r.status === status) return;
  if (r.status !== "request" && r.status !== "confirmed" && r.status !== "cancelled")
    throw new InputError("This booking can no longer be changed here.");
  if (HOLDING.includes(status) && r.status === "cancelled") {
    const lines = await scope.selectFrom("rental_booking_lines").select(["asset_id", "qty"]).where("booking_id", "=", id).execute();
    const rows = await scope
      .selectFrom("rental_assets")
      .select(["id", "name", "quantity", "buffer_minutes", "archived_at"])
      .where(
        "id",
        "in",
        lines.map((l) => l.asset_id),
      )
      .execute();
    for (const a of rows) if (a.archived_at !== null) throw new InputError(`${a.name} is archived. Restore it first.`);
    const assets = new Map(rows.map((a) => [a.id, { name: a.name, quantity: Number(a.quantity), buffer: Number(a.buffer_minutes) }]));
    await requireFree(
      scope,
      lines.map((l) => ({ assetId: l.asset_id, qty: Number(l.qty), priceCents: null })),
      assets,
      Number(r.from_at),
      Number(r.to_at),
      id,
    );
  }
  await scope.updateTable("rental_bookings").set({ status, updated_at: now }).where("id", "=", id).execute();
}

/** Only a cancelled booking is removed; the rest stay as the record of what was rented. */
export async function deleteBooking(scope: CompanyScope, id: string): Promise<void> {
  const r = await scope.selectFrom("rental_bookings").select(["id", "status"]).where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That booking is gone.");
  if (r.status !== "cancelled") throw new InputError("Cancel the booking first. Only a cancelled booking can be removed.");
  await scope.deleteFrom("rental_bookings").where("id", "=", id).execute();
}

/** Counts for the overview: bookings still to come or out, and what is handed over or due back today on the wall clock of the first place, what is out past its end, and requests still to answer. */
export async function bookingFigures(
  scope: CompanyScope,
  now = Date.now(),
): Promise<{ bookings: number; handoversToday: number; returnsToday: number; overdue: number; requests: number }> {
  const open = await scope
    .selectFrom("rental_bookings")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("status", "in", [...HOLDING])
    .where("to_at", ">", now)
    .executeTakeFirst();
  const site = await scope.selectFrom("sites").select("time_zone").orderBy("created_at").executeTakeFirst();
  const tz = site?.time_zone ?? "UTC";
  const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: tz });
  const start = dayStart(today, tz);
  const stop = dayStart(nextDay(today), tz);
  const count = async (column: "from_at" | "to_at", statuses: BookingStatus[]) =>
    Number(
      (
        await scope
          .selectFrom("rental_bookings")
          .select((eb) => eb.fn.countAll().as("n"))
          .where("status", "in", statuses)
          .where(column, ">=", start)
          .where(column, "<", stop)
          .executeTakeFirst()
      )?.n ?? 0,
    );
  const late = await scope
    .selectFrom("rental_bookings")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("status", "=", "out")
    .where("to_at", "<", now)
    .executeTakeFirst();
  const asked = await scope
    .selectFrom("rental_bookings")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("status", "=", "request")
    .where("to_at", ">", now)
    .executeTakeFirst();
  return {
    bookings: Number(open?.n ?? 0),
    handoversToday: await count("from_at", ["confirmed"]),
    returnsToday: await count("to_at", ["out"]),
    overdue: Number(late?.n ?? 0),
    requests: Number(asked?.n ?? 0),
  };
}
