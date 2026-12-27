import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Reports (ADR 0044, phase 5): counts and money only, per item over a period. A booking counts once it went out (out, returned, closed);
 * the time it held an item is its overlap with the period times how many, and its price is shared out by that overlap, so a rental that
 * runs past the end of the period counts only for the part inside. Money is answered only to a reader who sees money.
 */
const DAY = 86_400_000;
export const REPORT_DAYS_MAX = 366;
const WENT_OUT = ["out", "returned", "closed"] as const;

export interface AssetFigures {
  assetId: string;
  name: string;
  category: string | null;
  quantity: number;
  bookings: number;
  /** Unit-days held by rentals that went out. */
  heldDays: number;
  /** Held share of the period, whole percent, over every unit of the item. */
  utilisationPercent: number;
  /** Unit-days nobody held the item. */
  idleDays: number;
  revenueCents?: number;
  damageCostCents?: number;
}
export interface RentalReport {
  from: number;
  to: number;
  days: number;
  assets: AssetFigures[];
  totals: { bookings: number; heldDays: number; revenueCents?: number; damageCostCents?: number };
  deposits: { count: number; heldCents?: number };
  damageOpen: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function period(from: unknown, to: unknown): { from: number; to: number } {
  if (typeof from !== "number" || typeof to !== "number" || !Number.isFinite(from) || !Number.isFinite(to))
    throw new InputError("Choose the first and the last day of the report.", "from");
  if (to <= from) throw new InputError("The report must end after it starts.", "to");
  if (to - from > REPORT_DAYS_MAX * DAY) throw new InputError(`A report covers at most ${REPORT_DAYS_MAX} days.`, "to");
  return { from, to };
}

export async function rentalReport(
  scope: CompanyScope,
  input: { from?: unknown; to?: unknown; siteId?: string },
  opts: { withMoney: boolean },
): Promise<RentalReport> {
  const { from, to } = period(input.from, input.to);
  let assets = scope.selectFrom("rental_assets").select(["id", "name", "category", "quantity"]).orderBy("name");
  if (input.siteId) assets = assets.where("site_id", "=", input.siteId);
  const list = await assets.execute();
  const ids = new Set(list.map((a) => a.id));

  const rows = await scope
    .selectFrom("rental_booking_lines")
    .innerJoin("rental_bookings", "rental_bookings.id", "rental_booking_lines.booking_id")
    .select([
      "rental_booking_lines.booking_id as booking",
      "rental_booking_lines.asset_id as asset",
      "rental_booking_lines.qty as qty",
      "rental_booking_lines.price_cents as price",
      "rental_bookings.from_at as from_at",
      "rental_bookings.to_at as to_at",
    ])
    .where("rental_bookings.status", "in", [...WENT_OUT])
    .where("rental_bookings.from_at", "<", to)
    .where("rental_bookings.to_at", ">", from)
    .execute();

  const damage = await scope
    .selectFrom("rental_damage")
    .select(["asset_id", "cost_cents"])
    .where("found_at", ">=", from)
    .where("found_at", "<", to)
    .execute();

  const days = (to - from) / DAY;
  const figures = new Map<string, { held: number; revenue: number; bookings: Set<string>; damage: number }>();
  for (const a of list) figures.set(a.id, { held: 0, revenue: 0, bookings: new Set(), damage: 0 });
  for (const r of rows) {
    const f = figures.get(r.asset);
    if (!f || !ids.has(r.asset)) continue;
    const start = Math.max(Number(r.from_at), from);
    const stop = Math.min(Number(r.to_at), to);
    const inside = Math.max(0, stop - start);
    const whole = Math.max(1, Number(r.to_at) - Number(r.from_at));
    f.held += (inside * Number(r.qty)) / DAY;
    f.revenue += (Number(r.price) * inside) / whole;
    f.bookings.add(r.booking);
  }
  for (const d of damage) {
    const f = figures.get(d.asset_id);
    if (f) f.damage += Number(d.cost_cents ?? 0);
  }

  const out: AssetFigures[] = list.map((a) => {
    const f = figures.get(a.id)!;
    const capacity = days * Number(a.quantity);
    return {
      assetId: a.id,
      name: a.name,
      category: a.category,
      quantity: Number(a.quantity),
      bookings: f.bookings.size,
      heldDays: round1(f.held),
      utilisationPercent: capacity > 0 ? Math.min(100, Math.round((f.held / capacity) * 100)) : 0,
      idleDays: round1(Math.max(0, capacity - f.held)),
      ...(opts.withMoney ? { revenueCents: Math.round(f.revenue), damageCostCents: f.damage } : {}),
    };
  });

  const held = await scope
    .selectFrom("rental_bookings")
    .select((eb) => [eb.fn.countAll().as("n"), eb.fn.sum<number>("deposit_cents").as("sum")])
    .where("deposit_taken_at", "is not", null)
    .where("deposit_settled_at", "is", null)
    .where("status", "!=", "cancelled")
    .executeTakeFirst();
  const open = await scope
    .selectFrom("rental_damage")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("fixed_at", "is", null)
    .executeTakeFirst();

  const sum = (pick: (a: AssetFigures) => number) => out.reduce((n, a) => n + pick(a), 0);
  return {
    from,
    to,
    days,
    assets: out,
    totals: {
      bookings: new Set(rows.filter((r) => ids.has(r.asset)).map((r) => r.booking)).size,
      heldDays: round1(sum((a) => a.heldDays)),
      ...(opts.withMoney ? { revenueCents: sum((a) => a.revenueCents ?? 0), damageCostCents: sum((a) => a.damageCostCents ?? 0) } : {}),
    },
    deposits: { count: Number(held?.n ?? 0), ...(opts.withMoney ? { heldCents: Number(held?.sum ?? 0) } : {}) },
    damageOpen: Number(open?.n ?? 0),
  };
}

const cell = (v: string | number) => {
  const s = String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The report as CSV rows (semicolons, for Excel in Belgium), one row per item. Amounts in euros with a decimal comma. */
export function reportCsv(r: RentalReport): string {
  const money = r.assets.some((a) => a.revenueCents !== undefined);
  const euro = (c: number | undefined) => ((c ?? 0) / 100).toFixed(2).replace(".", ",");
  const head = ["Item", "Category", "Number", "Rentals", "Days held", "Used %", "Days idle", ...(money ? ["Revenue", "Damage cost"] : [])];
  const lines = r.assets.map((a) => [
    a.name,
    a.category ?? "",
    a.quantity,
    a.bookings,
    String(a.heldDays).replace(".", ","),
    a.utilisationPercent,
    String(a.idleDays).replace(".", ","),
    ...(money ? [euro(a.revenueCents), euro(a.damageCostCents)] : []),
  ]);
  return [head, ...lines].map((row) => row.map(cell).join(";")).join("\r\n") + "\r\n";
}
