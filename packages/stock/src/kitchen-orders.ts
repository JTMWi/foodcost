import { businessDate, type CompanyScope } from "@foodcost/db";
import { InputError, readAddons, soldToday, stationOfDishes, type Addon } from "@foodcost/kitchen";
import { recordUsage } from "./usage.ts";

/**
 * Orders for the kitchen before a till sends them (ADR 0029, amendment "orders, courses and the timer"): front of house books several
 * dishes as one order (a table or a name; never a price), a kitchen display accepts it with a tap and marks its dishes done.
 *
 * - A line keeps the dish's name, course, station and minutes to plate as they were when it was booked.
 * - Accepting is per display: it accepts the lines that display owns (its stations, and the dishes without a station). The minutes to
 *   plate count down from that moment.
 * - Done books the dish as sold through `recordUsage`, with the line's id as the event's id, so it is recorded once and shows in the
 *   Order History, where a guest sending it back is marked. Booking an order moves no stock by itself.
 * - An order is closed when every line is done, taken off or out of stock.
 * - Amendment "correct, wait and out of stock": a line carries the add-ons chosen for it (a copy of the dish's, so Done can take their
 *   ingredients from the stock with the dish), minutes of extra wait, and when the kitchen said it is out of stock. What the kitchen
 *   says (wait, out of stock) is a notice for the person who booked the order: see `orderNotices`.
 */
export interface TicketLine {
  id: string;
  name: string;
  qty: number;
  note: string | null;
  course: string | null;
  stationId: string | null;
  plateMinutes: number | null;
  acceptedAt: number | null;
  doneAt: number | null;
  /** The add-ons chosen for this line, and those that can be chosen (the dish's now, and what the line has). Names only. */
  addons: { id: string; name: string }[];
  addonChoices: { id: string; name: string }[];
  /** Minutes the kitchen added to the wait. */
  extraMinutes: number;
  /** When the kitchen said it is out of stock: it is not made any more. */
  outAt: number | null;
  /** True when the asking display makes it: one of its stations, or a dish without a station. */
  own: boolean;
  /** True when the dish says how it is served (words or pictures): the display can open them with a tap, they are never on the card. */
  served: boolean;
}
/** How a dish of an order is served, as the display shows it after a tap: words and picture ids, never a price. */
export interface LineServing {
  name: string;
  instructions: string | null;
  photos: string[];
}
const photoIds = (json: string | null): string[] => {
  try {
    return (JSON.parse(json ?? "[]") as unknown[]).filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
};
export interface Ticket {
  id: string;
  label: string;
  note: string | null;
  at: number;
  /** When it is wanted, if it was booked ahead; null = for now. */
  readyAt: number | null;
  /** "dine_in" or "takeout" when the booker said, and how many guests; null = not said. */
  kind: OrderKind | null;
  guests: number | null;
  /** When someone let it go before its time; null = not released. */
  releasedAt: number | null;
  /** True while it waits for its time: displays list it as upcoming, and it can't be accepted or done. */
  parked: boolean;
  /** When a parked order turns into a normal one by itself: the wanted time minus the longest minutes to plate of its dishes. */
  showsAt: number | null;
  lines: TicketLine[];
}

/**
 * When a parked order turns into a normal one by itself, or null when it is not parked at `now`: the wanted time minus the longest
 * minutes to plate (with extra wait) of its dishes, unless someone released it.
 */
export function parkedUntil(
  order: { readyAt: number | null; releasedAt: number | null },
  lines: readonly { plateMinutes: number | null; extraMinutes: number | null }[],
  now: number,
): number | null {
  if (order.readyAt == null || order.releasedAt != null) return null;
  const lead = Math.max(0, ...lines.map((l) => (l.plateMinutes ?? 0) + (l.extraMinutes ?? 0))) * 60_000;
  const showsAt = order.readyAt - lead;
  return now < showsAt ? showsAt : null;
}

/** How far ahead an order can be parked: any day within a year (a booking's pre-order may be made weeks before). */
export const PARK_AHEAD_MS = 366 * 24 * 3_600_000;
/** How far ahead a kitchen display lists parked orders ("Coming up"): the next day. Later ones wait on the phone's list. */
export const DISPLAY_AHEAD_MS = 24 * 3_600_000;

export const ORDER_KINDS = ["dine_in", "takeout"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
export const GUESTS_MAX = 99;
/** The kind of an order, checked: null when none was given. */
function cleanKind(raw: unknown): OrderKind | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string" || !(ORDER_KINDS as readonly string[]).includes(raw)) throw new InputError("Say dine in or takeout.", "kind");
  return raw as OrderKind;
}
/** Whether an order is on the wait time screen: said, or a takeout order is and any other is not. */
function cleanBoard(raw: unknown, kind: OrderKind | null): boolean {
  if (raw == null) return kind === "takeout";
  if (typeof raw !== "boolean") throw new InputError("Say whether the order is on the wait time screen.", "board");
  return raw;
}
/** The first word of a guest's name, for a screen everyone can see; null when there is none. */
export function boardName(raw: unknown): string | null {
  const first = text(raw, 60)?.split(" ")[0] ?? "";
  return first ? first.slice(0, 20) : null;
}
/** The highest number on a wait time screen; one more than the largest given out on this business day at the site, and 1 again after this. */
export const BOARD_NUMBER_MAX = 999;
export async function nextBoardNumber(scope: CompanyScope, siteId: string, now: number): Promise<number> {
  const site = await scope
    .selectFrom("sites")
    .select(["time_zone", "business_day_starts_minute"])
    .where("id", "=", siteId)
    .executeTakeFirst();
  const today = site ? businessDate(now, site.time_zone, site.business_day_starts_minute) : null;
  const rows = await scope
    .selectFrom("kitchen_orders")
    .select(["board_number", "created_at"])
    .where("site_id", "=", siteId)
    .where("board_number", "is not", null)
    .where("created_at", ">", now - 48 * 3_600_000)
    .execute();
  const given = rows
    .filter((r) => !site || businessDate(Number(r.created_at), site.time_zone, site.business_day_starts_minute) === today)
    .map((r) => Number(r.board_number));
  const next = Math.max(0, ...given) + 1;
  return next > BOARD_NUMBER_MAX ? 1 : next;
}
/** The number of guests, checked: null when none was given. */
function cleanGuests(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > GUESTS_MAX)
    throw new InputError(`Say how many guests, from 1 to ${GUESTS_MAX}.`, "guests");
  return raw;
}

const LINES_MAX = 60;
const text = (raw: unknown, max: number): string | null => {
  const s = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  return s ? s.slice(0, max) : null;
};
/** Of the add-ons that can be chosen, those asked for by id (or by name), each once. */
function chosen(asked: unknown, offered: readonly Addon[]): Addon[] {
  if (asked == null) return [];
  if (!Array.isArray(asked)) throw new InputError("Send the add-ons as a list.", "lines");
  const want = asked.filter((x): x is string => typeof x === "string");
  return offered.filter((o) => want.includes(o.id) || want.some((w) => w.toLowerCase() === o.name.toLowerCase()));
}
const brief = (list: readonly Addon[]) => list.map((a) => ({ id: a.id, name: a.name }));
/** Still to make: not done, not taken off, not out of stock. */
const toMake = (l: { doneAt: number | null; outAt: number | null }) => l.doneAt == null && l.outAt == null;
const owns = (stations: readonly string[], stationId: string | null) => !stations.length || !stationId || stations.includes(stationId);

/** The wanted time of a parked order, checked: null when none was given; a minute of slack for a clock a little behind. */
function cleanReadyAt(raw: unknown, now: number): number | null {
  if (raw == null) return null;
  if (typeof raw !== "number" || !Number.isFinite(raw)) throw new InputError("Say when the order is wanted.", "readyAt");
  if (raw < now - 60_000) throw new InputError("That time has already passed.", "readyAt");
  if (raw > now + PARK_AHEAD_MS) throw new InputError("An order can be parked for at most a year ahead.", "readyAt");
  return Math.round(raw);
}

/**
 * A site with our registered till takes its orders at the till, where each one is signed (a registration for the fiscal data module).
 * A kitchen order booked here would never be signed, so the phone app, the online page and a quote refuse it. The till itself books
 * through `recordTillEvent`, which does not ask. `message` is for the person who asks; the online page gives a guest its own words.
 */
export async function refuseWhereTillSigns(scope: CompanyScope, siteId: unknown, message?: string): Promise<void> {
  if (typeof siteId !== "string") return;
  const site = await scope.selectFrom("sites").select("fiscal_mode").where("id", "=", siteId).executeTakeFirst();
  if (site?.fiscal_mode === "own_till")
    throw new InputError(message ?? "This site takes its orders at the till, where they are signed. Book the order there.", "siteId");
}

/** Books an order: a table or a name, and its dishes. Returns the order's id. */
export async function bookOrder(
  scope: CompanyScope,
  input: {
    siteId: unknown;
    label: unknown;
    note?: unknown;
    kind?: unknown;
    guests?: unknown;
    lines: unknown;
    userId: string | null;
    now?: number;
    /** When the order is wanted (epoch ms), to park it until a little before: not in the past, at most a year ahead. Left out = for now. */
    readyAt?: unknown;
    /** A till's own id for the order (and `id` on each line): sending it again books nothing twice. */
    id?: string;
    /** Put the order on the wait time screen: true or false; left out = a takeout order is, any other is not. */
    board?: unknown;
    /** The guest's name, for the wait time screen: only the first word is kept. Left out = a number only. */
    boardName?: unknown;
    /** False for a till's order: it was already sold at the counter, so the daily limit cannot refuse it (the dish still shows as sold out). */
    keepToLimit?: boolean;
  },
): Promise<string> {
  if (input.id && (await scope.selectFrom("kitchen_orders").select("id").where("id", "=", input.id).executeTakeFirst())) return input.id;
  const site =
    typeof input.siteId === "string"
      ? await scope.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst()
      : undefined;
  if (!site) throw new InputError("Choose the site.", "siteId");
  const label = text(input.label, 40);
  if (!label) throw new InputError("Say which table or name the order is for.", "label");
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new InputError("Add at least one dish.", "lines");
  if (input.lines.length > LINES_MAX)
    throw new InputError(`An order has at most ${LINES_MAX} lines.`, "lines", {
      key: "An order has at most {{LINES_MAX}} lines.",
      values: { LINES_MAX },
    });
  const asked = input.lines.map((l) => {
    const o = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
    const qty = o.qty === undefined ? 1 : o.qty;
    if (typeof o.menuItemId !== "string") throw new InputError("Choose a dish from the menu.", "lines");
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 99)
      throw new InputError("How many is a whole number from 1 to 99.", "lines");
    return {
      menuItemId: o.menuItemId,
      qty,
      note: text(o.note, 120),
      addons: o.addons,
      id: typeof o.id === "string" ? o.id : crypto.randomUUID(),
    };
  });
  const ids = [...new Set(asked.map((l) => l.menuItemId))];
  const dishes = new Map(
    (
      await scope
        .selectFrom("menu_items")
        .select(["id", "name", "course", "plate_minutes", "addons", "daily_limit"])
        .where("id", "in", ids)
        .where("archived_at", "is", null)
        .execute()
    ).map((d) => [d.id, d]),
  );
  if (dishes.size !== ids.length) throw new InputError("One of the dishes is no longer on the menu.", "lines");
  const stations = await stationOfDishes(scope, site.id);
  const now = input.now ?? Date.now();
  const readyAt = cleanReadyAt(input.readyAt, now);
  await refusePastLimit(scope, site.id, asked, dishes, readyAt, now, input.keepToLimit !== false);
  await sweepNotices(scope, now);
  const kind = cleanKind(input.kind);
  const board = cleanBoard(input.board, kind);
  const id = input.id ?? crypto.randomUUID();
  await scope
    .insertInto("kitchen_orders", {
      id,
      site_id: site.id,
      label,
      note: text(input.note, 200),
      kind,
      guests: cleanGuests(input.guests),
      created_by: input.userId,
      created_at: now,
      closed_at: null,
      ready_at: readyAt,
      released_at: null,
      released_by: null,
      board: board ? 1 : 0,
      board_number: board ? await nextBoardNumber(scope, site.id, now) : null,
      board_name: boardName(input.boardName),
      handed_at: null,
    })
    .execute();
  let position = 0;
  for (const l of asked) {
    const d = dishes.get(l.menuItemId)!;
    await scope
      .insertInto("kitchen_order_lines", {
        id: l.id,
        order_id: id,
        position: position++,
        menu_item_id: d.id,
        name: d.name,
        qty: l.qty,
        note: l.note,
        course: d.course,
        station_id: stations.get(d.id) ?? null,
        plate_minutes: d.plate_minutes,
        accepted_at: null,
        done_at: null,
        removed_at: null,
        addons: JSON.stringify(chosen(l.addons, readAddons(d.addons))),
        extra_minutes: null,
        out_at: null,
      })
      .execute();
  }
  return id;
}

/** Refuses an order that would take a dish past its daily limit at this site, saying how many are left. An order for another day is not counted against today. */
async function refusePastLimit(
  scope: CompanyScope,
  siteId: string,
  asked: readonly { menuItemId: string; qty: number }[],
  dishes: ReadonlyMap<string, { name: string; daily_limit: number | null }>,
  readyAt: number | null,
  now: number,
  keep: boolean,
) {
  if (!keep || ![...dishes.values()].some((d) => d.daily_limit != null)) return;
  const site = await scope
    .selectFrom("sites")
    .select(["time_zone", "business_day_starts_minute"])
    .where("id", "=", siteId)
    .executeTakeFirst();
  if (!site) return;
  if (
    readyAt != null &&
    businessDate(readyAt, site.time_zone, site.business_day_starts_minute) !==
      businessDate(now, site.time_zone, site.business_day_starts_minute)
  )
    return;
  const sold = await soldToday(scope, { siteId, now });
  const wanted = new Map<string, number>();
  for (const l of asked) wanted.set(l.menuItemId, (wanted.get(l.menuItemId) ?? 0) + l.qty);
  for (const [id, qty] of wanted) {
    const d = dishes.get(id);
    if (!d || d.daily_limit == null) continue;
    const left = Math.max(0, d.daily_limit - (sold.get(id) ?? 0));
    if (qty > left) throw new InputError(left === 0 ? `${d.name} is sold out for today.` : `${d.name}: only ${left} left today.`, "lines");
  }
}

async function tickets(
  scope: CompanyScope,
  siteId: string,
  stations: readonly string[],
  which: "open" | { id: string },
  now = Date.now(),
  /** Leaves out parked orders wanted after this moment (a display lists only the next day). */
  readyBefore?: number,
): Promise<Ticket[]> {
  let q = scope
    .selectFrom("kitchen_orders")
    .select(["id", "label", "note", "kind", "guests", "created_at", "ready_at", "released_at"])
    .where("site_id", "=", siteId);
  q = which === "open" ? q.where("closed_at", "is", null) : q.where("id", "=", which.id);
  if (readyBefore != null) q = q.where((eb) => eb.or([eb("ready_at", "is", null), eb("ready_at", "<=", readyBefore)]));
  const orders = await q
    .orderBy("created_at")
    .limit(which === "open" && readyBefore == null ? 500 : 200)
    .execute();
  if (!orders.length) return [];
  const lines = await scope
    .selectFrom("kitchen_order_lines")
    .selectAll()
    .where(
      "order_id",
      "in",
      orders.map((o) => o.id),
    )
    .where("removed_at", "is", null)
    .orderBy("position")
    .execute();
  const dishIds = [...new Set(lines.map((l) => l.menu_item_id).filter((x): x is string => !!x))];
  const offered = new Map(
    dishIds.length
      ? (
          await scope
            .selectFrom("menu_items")
            .select(["id", "addons", "serving_instructions", "serving_photos"])
            .where("id", "in", dishIds)
            .execute()
        ).map((d) => [d.id, { addons: readAddons(d.addons), served: !!d.serving_instructions || photoIds(d.serving_photos).length > 0 }])
      : [],
  );
  return orders.map((o) => {
    const mine = lines.filter((l) => l.order_id === o.id);
    const readyAt = o.ready_at == null ? null : Number(o.ready_at);
    const releasedAt = o.released_at == null ? null : Number(o.released_at);
    const lead = Math.max(0, ...mine.map((l) => (l.plate_minutes ?? 0) + (l.extra_minutes ?? 0))) * 60_000;
    const showsAt = readyAt == null ? null : readyAt - lead;
    const parked =
      parkedUntil(
        { readyAt, releasedAt },
        mine.map((l) => ({ plateMinutes: l.plate_minutes, extraMinutes: l.extra_minutes })),
        now,
      ) != null;
    return {
      id: o.id,
      label: o.label,
      note: o.note,
      at: Number(o.created_at),
      readyAt,
      kind: o.kind === "dine_in" || o.kind === "takeout" ? o.kind : null,
      guests: o.guests,
      releasedAt,
      parked,
      showsAt,
      lines: mine.map((l) => {
        const has = readAddons(l.addons);
        const known = offered.get(l.menu_item_id ?? "");
        const dish = known?.addons ?? [];
        return {
          id: l.id,
          name: l.name,
          qty: Number(l.qty),
          note: l.note,
          course: l.course,
          stationId: l.station_id,
          plateMinutes: l.plate_minutes,
          acceptedAt: l.accepted_at == null ? null : Number(l.accepted_at),
          doneAt: l.done_at == null ? null : Number(l.done_at),
          addons: brief(has),
          addonChoices: brief([...dish, ...has.filter((h) => !dish.some((d) => d.id === h.id))]),
          extraMinutes: l.extra_minutes ?? 0,
          outAt: l.out_at == null ? null : Number(l.out_at),
          own: owns(stations, l.station_id),
          served: known?.served ?? false,
        };
      }),
    };
  });
}

/**
 * The orders a display still has work on, oldest first: those with a line of its own that is not done. `stations` are the stations the
 * display shows (already checked to exist); none means every line is its own. Every line of such an order is returned, own or not.
 */
export async function openOrders(
  scope: CompanyScope,
  opts: { siteId: string; stations?: readonly string[]; now?: number },
): Promise<Ticket[]> {
  const now = opts.now ?? Date.now();
  return (await tickets(scope, opts.siteId, opts.stations ?? [], "open", now, now + DISPLAY_AHEAD_MS)).filter(
    (t) => !t.parked && t.lines.some((l) => l.own && toMake(l)),
  );
}

/** The parked orders a display has dishes in, soonest wanted first. Nothing to accept or finish yet; "start now" is `releaseOrder`. */
export async function upcomingOrders(
  scope: CompanyScope,
  opts: { siteId: string; stations?: readonly string[]; now?: number },
): Promise<Ticket[]> {
  const now = opts.now ?? Date.now();
  return (await tickets(scope, opts.siteId, opts.stations ?? [], "open", now, now + DISPLAY_AHEAD_MS))
    .filter((t) => t.parked && t.lines.some((l) => l.own && toMake(l)))
    .sort((a, b) => a.readyAt! - b.readyAt! || a.at - b.at);
}

/** Every parked order of the site, for whoever books orders (they see all dishes, whatever the station). */
export async function parkedOrders(scope: CompanyScope, opts: { siteId: string; now?: number }): Promise<Ticket[]> {
  return (await tickets(scope, opts.siteId, [], "open", opts.now))
    .filter((t) => t.parked)
    .sort((a, b) => a.readyAt! - b.readyAt! || a.at - b.at);
}

const refuseParked = (t: Ticket) => {
  if (t.parked) throw new InputError("That order is parked for later. Start it first.", "id");
};

/**
 * A server or a cook lets a parked order go before its time (C1: anyone who may use the order). It is then a normal order. The person
 * who booked it is told once, unless they released it themselves. Asked twice, or for an order that is not parked, nothing changes.
 */
export async function releaseOrder(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; by: string; byUser?: boolean; now?: number },
): Promise<Ticket> {
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, [], input.orderId, now);
  if (ticket.parked) {
    await scope
      .updateTable("kitchen_orders")
      .set({ released_at: now, released_by: input.by })
      .where("id", "=", ticket.id)
      .where("released_at", "is", null)
      .execute();
    const order = await scope.selectFrom("kitchen_orders").select("created_by").where("id", "=", ticket.id).executeTakeFirst();
    if (order?.created_by && !(input.byUser && order.created_by === input.by))
      await scope
        .insertInto("kitchen_order_notices", {
          id: crypto.randomUUID(),
          site_id: input.siteId,
          order_id: ticket.id,
          line_id: null,
          kind: "released",
          label: ticket.label,
          dish: ticket.lines
            .map((l) => l.name)
            .join(", ")
            .slice(0, 120),
          minutes: null,
          for_user: order.created_by,
          created_at: now,
          seen_at: null,
          seen_by: null,
        })
        .execute();
  }
  return one(scope, input.siteId, [], input.orderId, now);
}

/** Puts a released order back to waiting for its time, as long as no dish was accepted or done. */
export async function parkAgain(scope: CompanyScope, input: { orderId: string; siteId: string; now?: number }): Promise<Ticket> {
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, [], input.orderId, now);
  if (ticket.releasedAt == null || ticket.readyAt == null) return ticket;
  if (ticket.lines.some((l) => l.acceptedAt != null || l.doneAt != null)) throw new InputError("The kitchen already started on it.", "id");
  if (ticket.readyAt <= now) throw new InputError("Its time has come, so it can't wait any more.", "id");
  await scope.updateTable("kitchen_orders").set({ released_at: null, released_by: null }).where("id", "=", ticket.id).execute();
  return one(scope, input.siteId, [], input.orderId, now);
}

/** Changes the wanted time of an order that has not started (parked or released, nothing accepted). */
export async function moveParked(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; readyAt: unknown; now?: number },
): Promise<Ticket> {
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, [], input.orderId, now);
  if (ticket.readyAt == null) throw new InputError("That order was not parked.", "id");
  if (ticket.lines.some((l) => l.acceptedAt != null || l.doneAt != null)) throw new InputError("The kitchen already started on it.", "id");
  const readyAt = cleanReadyAt(input.readyAt, now);
  if (readyAt == null) throw new InputError("Say when the order is wanted.", "readyAt");
  await scope
    .updateTable("kitchen_orders")
    .set({ ready_at: readyAt, released_at: null, released_by: null })
    .where("id", "=", ticket.id)
    .execute();
  return one(scope, input.siteId, [], input.orderId, now);
}

/** Takes a parked order off before the kitchen started on it: its dishes are removed and the order closes. */
export async function cancelParked(scope: CompanyScope, input: { orderId: string; siteId: string; now?: number }): Promise<void> {
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, [], input.orderId, now);
  if (ticket.readyAt == null) throw new InputError("Only an order booked for later can be taken off here.", "id");
  if (ticket.lines.some((l) => l.acceptedAt != null || l.doneAt != null)) throw new InputError("The kitchen already started on it.", "id");
  await scope
    .updateTable("kitchen_order_lines")
    .set({ removed_at: now })
    .where("order_id", "=", ticket.id)
    .where("removed_at", "is", null)
    .execute();
  await scope.updateTable("kitchen_orders").set({ closed_at: now }).where("id", "=", ticket.id).execute();
}

/** Closes the order when nothing is left to make (done, taken off or out of stock). True when it closed. */
async function closeIfFinished(scope: CompanyScope, orderId: string, now: number): Promise<boolean> {
  const rows = await scope
    .selectFrom("kitchen_order_lines")
    .select(["done_at", "out_at"])
    .where("order_id", "=", orderId)
    .where("removed_at", "is", null)
    .execute();
  if (rows.some((r) => r.done_at == null && r.out_at == null)) return false;
  await scope.updateTable("kitchen_orders").set({ closed_at: now }).where("id", "=", orderId).where("closed_at", "is", null).execute();
  return true;
}

async function one(scope: CompanyScope, siteId: string, stations: readonly string[], orderId: string, now?: number): Promise<Ticket> {
  const found = (await tickets(scope, siteId, stations, { id: orderId }, now))[0];
  if (!found) throw new InputError("That order isn't there any more.", "id");
  return found;
}

/**
 * How one dish of an open order at the site is served: the dish's own words and pictures as they are now. Null when the line is not
 * there (another site, a closed order, a line taken off) or its dish is gone. A display asks for it only after a tap on the dish.
 */
export async function servingOfLine(
  scope: CompanyScope,
  input: { orderId: string; lineId: string; siteId: string },
): Promise<LineServing | null> {
  const order = await scope
    .selectFrom("kitchen_orders")
    .select("id")
    .where("id", "=", input.orderId)
    .where("site_id", "=", input.siteId)
    .where("closed_at", "is", null)
    .executeTakeFirst();
  if (!order) return null;
  const line = await scope
    .selectFrom("kitchen_order_lines")
    .select(["menu_item_id", "name"])
    .where("id", "=", input.lineId)
    .where("order_id", "=", order.id)
    .where("removed_at", "is", null)
    .executeTakeFirst();
  if (!line?.menu_item_id) return null;
  const dish = await scope
    .selectFrom("menu_items")
    .select(["serving_instructions", "serving_photos"])
    .where("id", "=", line.menu_item_id)
    .executeTakeFirst();
  if (!dish) return null;
  return { name: line.name, instructions: dish.serving_instructions, photos: photoIds(dish.serving_photos) };
}

/** A display accepts an order: its own lines that nobody accepted yet start counting from now. Asked twice, nothing changes. */
export async function acceptOrder(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; stations?: readonly string[]; now?: number },
): Promise<Ticket> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId, now);
  refuseParked(ticket);
  const ids = ticket.lines.filter((l) => l.own && l.acceptedAt == null && toMake(l)).map((l) => l.id);
  if (ids.length) await scope.updateTable("kitchen_order_lines").set({ accepted_at: now }).where("id", "in", ids).execute();
  return one(scope, input.siteId, stations, input.orderId);
}

/**
 * Marks the display's own lines of an order done (or one of them), and books each as sold. A line nobody accepted is accepted at the
 * same moment. A dish that can't be booked (it left the menu) is still done: the kitchen is never held up by the stock.
 */
export async function finishLines(
  scope: CompanyScope,
  input: {
    orderId: string;
    siteId: string;
    stations?: readonly string[];
    lineId?: string | null;
    userId: string | null;
    deviceId?: string | null;
    now?: number;
  },
): Promise<Ticket> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId, now);
  refuseParked(ticket);
  const mine = ticket.lines.filter((l) => l.own && toMake(l) && (!input.lineId || l.id === input.lineId));
  if (input.lineId && !mine.length) throw new InputError("That dish isn't open on this display.", "lineId");
  const rows = mine.length
    ? await scope
        .selectFrom("kitchen_order_lines")
        .select(["id", "menu_item_id", "addons"])
        .where(
          "id",
          "in",
          mine.map((l) => l.id),
        )
        .execute()
    : [];
  for (const l of mine) {
    await scope
      .updateTable("kitchen_order_lines")
      .set({ done_at: now, accepted_at: l.acceptedAt ?? now })
      .where("id", "=", l.id)
      .execute();
    const row = rows.find((r) => r.id === l.id);
    const dish = row?.menu_item_id;
    if (!dish) continue;
    try {
      await recordUsage(scope, {
        kind: "sold",
        menuItemId: dish,
        qty: l.qty,
        siteId: input.siteId,
        userId: input.userId,
        deviceId: input.deviceId ?? null,
        stationId: l.stationId,
        // What the dish got on top comes off the stock with it: the add-on's amount for each portion.
        extras: readAddons(row.addons).map((a) => ({ ingredientId: a.ingredientId, qty: a.qty * l.qty, unit: a.unit, name: a.name })),
        eventId: l.id,
        at: now,
      });
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
    }
  }
  await closeIfFinished(scope, input.orderId, now);
  return one(scope, input.siteId, stations, input.orderId);
}

/**
 * A display corrects an order it has work on: takes back its Accept, changes how many of a dish, or takes a dish off. Only the
 * display's own dishes that are not done: a done dish was booked as sold, and is corrected like any sale (sent back, or in the
 * stock). An order with nothing left to make is closed.
 */
export async function correctOrder(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; stations?: readonly string[]; unaccept?: unknown; lines?: unknown; now?: number },
): Promise<Ticket | null> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId);
  const open = ticket.lines.filter((l) => l.own && toMake(l));
  const stored = open.length
    ? await scope
        .selectFrom("kitchen_order_lines")
        .leftJoin("menu_items", "menu_items.id", "kitchen_order_lines.menu_item_id")
        .select(["kitchen_order_lines.id", "kitchen_order_lines.addons as has", "menu_items.addons as dish"])
        .where(
          "kitchen_order_lines.id",
          "in",
          open.map((l) => l.id),
        )
        .execute()
    : [];
  if (input.lines != null && !Array.isArray(input.lines)) throw new InputError("Send the dishes to change as a list.", "lines");
  const asked = ((input.lines as unknown[] | null | undefined) ?? []).map((raw) => {
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const line = open.find((l) => l.id === o.lineId);
    if (!line) throw new InputError("That dish isn't open on this display, so it can't be changed here.", "lines");
    if (o.remove === true) return { id: line.id, remove: true as const };
    const set: { qty?: number; addons?: string } = {};
    if (o.qty !== undefined) {
      if (typeof o.qty !== "number" || !Number.isInteger(o.qty) || o.qty < 1 || o.qty > 99)
        throw new InputError("How many is a whole number from 1 to 99.", "lines");
      set.qty = o.qty;
    }
    // Add-ons: the whole list of ids as it should be now; only what the dish offers (or the line already had) is kept.
    if (o.addons !== undefined) {
      if (!Array.isArray(o.addons)) throw new InputError("Send the add-ons as a list.", "lines");
      const row = stored.find((r) => r.id === line.id);
      const has = readAddons(row?.has);
      const dish = readAddons(row?.dish);
      set.addons = JSON.stringify(chosen(o.addons, [...dish, ...has.filter((h) => !dish.some((d) => d.id === h.id))]));
    }
    if (!Object.keys(set).length) throw new InputError("Say what to change on the dish.", "lines");
    return { id: line.id, set };
  });
  for (const a of asked) {
    await scope
      .updateTable("kitchen_order_lines")
      .set("remove" in a ? { removed_at: now } : a.set)
      .where("id", "=", a.id)
      .execute();
    // The kitchen changed what a guest gets: the person who booked the order is told (taking back the accept changes nothing for a guest).
    await tell(scope, {
      ticket,
      line: open.find((l) => l.id === a.id)!,
      siteId: input.siteId,
      kind: "remove" in a ? "removed" : "changed",
      minutes: null,
      now,
    });
  }
  if (input.unaccept === true) {
    const ids = open.filter((l) => l.acceptedAt != null && !asked.some((a) => a.id === l.id && "remove" in a)).map((l) => l.id);
    if (ids.length) await scope.updateTable("kitchen_order_lines").set({ accepted_at: null }).where("id", "in", ids).execute();
  }
  if (await closeIfFinished(scope, input.orderId, now)) return null;
  return one(scope, input.siteId, stations, input.orderId);
}

const WAIT_MAX = 240;
function ownOpenLine(ticket: Ticket, lineId: unknown): TicketLine {
  const line = ticket.lines.find((l) => l.id === lineId && l.own && toMake(l));
  if (!line) throw new InputError("That dish isn't open on this display.", "lineId");
  return line;
}

/**
 * The kitchen adds wait to a dish of an order (or takes some back with a negative number): the timers of every display count it, and
 * the person who booked the order is told. Own dishes that are still to make only.
 */
export async function addWait(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; stations?: readonly string[]; lineId: unknown; minutes: unknown; now?: number },
): Promise<Ticket> {
  const stations = input.stations ?? [];
  const ticket = await one(scope, input.siteId, stations, input.orderId);
  const line = ownOpenLine(ticket, input.lineId);
  const m = input.minutes;
  if (typeof m !== "number" || !Number.isInteger(m) || m === 0 || Math.abs(m) > 60)
    throw new InputError("Extra wait is a whole number of minutes, at most 60 at a time.", "minutes");
  const total = line.extraMinutes + m;
  if (total < 0) throw new InputError("That is more than was added.", "minutes");
  if (total > WAIT_MAX)
    throw new InputError(`A dish gets at most ${WAIT_MAX} minutes of extra wait.`, "minutes", {
      key: "A dish gets at most {{WAIT_MAX}} minutes of extra wait.",
      values: { WAIT_MAX },
    });
  await scope
    .updateTable("kitchen_order_lines")
    .set({ extra_minutes: total || null })
    .where("id", "=", line.id)
    .execute();
  await tell(scope, { ticket, line, siteId: input.siteId, kind: "wait", minutes: total, now: input.now ?? Date.now() });
  return one(scope, input.siteId, stations, input.orderId);
}

/**
 * The kitchen says a dish of an order is out of stock (`out` true), or that it is there after all (false). An out-of-stock dish is not
 * made any more, and the person who booked the order is told. Returns the dish, so the caller can mark it sold out on the menu, and the
 * order as the display now has it.
 */
export async function markOut(
  scope: CompanyScope,
  input: { orderId: string; siteId: string; stations?: readonly string[]; lineId: unknown; out: boolean; now?: number },
): Promise<{ menuItemId: string | null; order: Ticket | null }> {
  const stations = input.stations ?? [];
  const now = input.now ?? Date.now();
  const ticket = await one(scope, input.siteId, stations, input.orderId);
  const line = input.out
    ? ownOpenLine(ticket, input.lineId)
    : ticket.lines.find((l) => l.id === input.lineId && l.own && l.outAt != null && l.doneAt == null);
  if (!line) throw new InputError("That dish isn't marked out of stock on this order.", "lineId");
  await scope
    .updateTable("kitchen_order_lines")
    .set({ out_at: input.out ? now : null })
    .where("id", "=", line.id)
    .execute();
  const row = await scope.selectFrom("kitchen_order_lines").select("menu_item_id").where("id", "=", line.id).executeTakeFirst();
  if (input.out) await closeIfFinished(scope, input.orderId, now);
  else await scope.updateTable("kitchen_orders").set({ closed_at: null }).where("id", "=", input.orderId).execute();
  await tell(scope, { ticket, line, siteId: input.siteId, kind: input.out ? "out" : "back", minutes: null, now });
  const after = (await tickets(scope, input.siteId, stations, { id: input.orderId }))[0] ?? null;
  return { menuItemId: row?.menu_item_id ?? null, order: after };
}

/**
 * Notices: what the kitchen said about an order. What changes only that order (extra wait, a dish changed or taken off) is for the person
 * who booked it; when that person does not confirm it within the business's minutes (`orders.noticeMinutes`, 2 to start with), everyone
 * who books orders gets it. What touches other guests too (a dish out of stock, or back) goes to everyone who books orders at once.
 * One tap by anyone who got it confirms it for all.
 */
export type NoticeKind = "wait" | "out" | "back" | "changed" | "removed" | "released";
export interface OrderNotice {
  id: string;
  kind: NoticeKind;
  /** The order's table or name, and the dish. */
  label: string;
  dish: string;
  /** wait: the extra minutes the dish has in all. */
  minutes: number | null;
  at: number;
  /** True for the person who booked the order; false for someone who got it because it was not confirmed in time. */
  mine: boolean;
  /** True when the notice is for everyone who books orders from the start (out of stock, in stock again). */
  everyone: boolean;
}

const NOTICE_KEY = "orders.noticeMinutes";
export const NOTICE_MINUTES = { start: 2, min: 1, max: 30 };

/** Minutes the person who booked an order has to confirm a notice before the others who book orders get it. */
export async function getNoticeMinutes(scope: CompanyScope): Promise<number> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", NOTICE_KEY).executeTakeFirst();
  const n = row ? Number(row.value) : NaN;
  return Number.isInteger(n) && n >= NOTICE_MINUTES.min && n <= NOTICE_MINUTES.max ? n : NOTICE_MINUTES.start;
}
export async function setNoticeMinutes(scope: CompanyScope, raw: unknown, now = Date.now()): Promise<number> {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < NOTICE_MINUTES.min || raw > NOTICE_MINUTES.max)
    throw new InputError(`Minutes to confirm is a whole number from ${NOTICE_MINUTES.min} to ${NOTICE_MINUTES.max}.`, "noticeMinutes", {
      key: "Minutes to confirm is a whole number from {{min}} to {{max}}.",
      values: { min: NOTICE_MINUTES.min, max: NOTICE_MINUTES.max },
    });
  await scope
    .insertInto("company_settings", { key: NOTICE_KEY, value: String(raw), updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: String(raw), updated_at: now }))
    .execute();
  return raw;
}

/**
 * Writes the notice of what the kitchen just said about a line. A message nobody confirmed yet about the same thing is replaced: more
 * wait on a dish is one notice with the new total (none when the wait is back to nothing), and "in stock again" takes back an
 * unconfirmed "out of stock" without a second notice.
 */
async function tell(
  scope: CompanyScope,
  input: { ticket: Ticket; line: TicketLine; siteId: string; kind: NoticeKind; minutes: number | null; now: number },
): Promise<void> {
  const { line, kind, now } = input;
  const before = kind === "back" ? "out" : kind;
  const open = await scope
    .selectFrom("kitchen_order_notices")
    .select("id")
    .where("line_id", "=", line.id)
    .where("kind", "=", before)
    .where("seen_at", "is", null)
    .execute();
  if (open.length)
    await scope
      .deleteFrom("kitchen_order_notices")
      .where(
        "id",
        "in",
        open.map((n) => n.id),
      )
      .execute();
  if (kind === "back" && open.length) return;
  if (kind === "wait" && !input.minutes) return;
  const order = await scope.selectFrom("kitchen_orders").select("created_by").where("id", "=", input.ticket.id).executeTakeFirst();
  await scope
    .insertInto("kitchen_order_notices", {
      id: crypto.randomUUID(),
      site_id: input.siteId,
      order_id: input.ticket.id,
      line_id: line.id,
      kind,
      label: input.ticket.label,
      dish: line.name,
      minutes: kind === "wait" ? input.minutes : null,
      for_user: kind === "out" || kind === "back" ? null : (order?.created_by ?? null),
      created_at: now,
      seen_at: null,
      seen_by: null,
    })
    .execute();
}

/** The notices one person should see now, oldest first: their own orders' at once, the others' once the time to confirm is over. */
export async function orderNotices(
  scope: CompanyScope,
  input: { userId: string; siteId?: string | null; now?: number },
): Promise<OrderNotice[]> {
  const now = input.now ?? Date.now();
  const late = now - (await getNoticeMinutes(scope)) * 60_000;
  let q = scope.selectFrom("kitchen_order_notices").selectAll().where("seen_at", "is", null);
  if (input.siteId) q = q.where("site_id", "=", input.siteId);
  const rows = await q.orderBy("created_at").limit(100).execute();
  return rows
    .filter((r) => r.for_user === input.userId || r.for_user == null || Number(r.created_at) <= late)
    .map((r) => ({
      id: r.id,
      kind: r.kind as NoticeKind,
      label: r.label,
      dish: r.dish,
      minutes: r.minutes,
      at: Number(r.created_at),
      mine: r.for_user === input.userId,
      everyone: r.for_user == null,
    }));
}

/** One tap: this person saw the notice. Asked twice, or by a second person, nothing changes. False when it is not there. */
export async function confirmNotice(scope: CompanyScope, input: { id: string; userId: string; now?: number }): Promise<boolean> {
  const row = await scope.selectFrom("kitchen_order_notices").select(["id", "seen_at"]).where("id", "=", input.id).executeTakeFirst();
  if (!row) return false;
  if (row.seen_at == null)
    await scope
      .updateTable("kitchen_order_notices")
      .set({ seen_at: input.now ?? Date.now(), seen_by: input.userId })
      .where("id", "=", row.id)
      .where("seen_at", "is", null)
      .execute();
  return true;
}

/** Notices are work under way: those of more than a day ago are swept when an order is booked. */
export async function sweepNotices(scope: CompanyScope, now = Date.now()): Promise<void> {
  await scope
    .deleteFrom("kitchen_order_notices")
    .where("created_at", "<", now - 24 * 3_600_000)
    .execute();
}
