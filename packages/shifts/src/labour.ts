import { InputError, type CompanyScope, type WorkerType } from "@foodcost/db";
import { shiftRows, type ShiftRow } from "./shifts.ts";
import { timesheetsOfWeek } from "./timesheets.ts";
import { addDays, dayOf, mondayOf } from "./time.ts";

/*
 * What a week costs in wages while it is planned (plan "Labour cost on the roster", phase 1). An estimate: the gross hourly wage
 * of the contract that runs on the day, times the paid minutes of the shift, plus the mark-up the business typed for that kind of
 * contract. It is not payroll: no premiums, no social security of its own. The server sends totals only, never a wage, and a
 * total over fewer than `MIN_PEOPLE` paid people is not shown as money to someone who may not read contracts.
 */

/** Fewest paid people a total needs before it is shown as money to someone without `hr read`. */
export const MIN_PEOPLE = 3;
/** The kinds of contract that can carry a mark-up, as Dimona names them. */
export const MARKUP_KINDS: readonly WorkerType[] = ["OTH", "STU", "FLX", "EXT"];
export type Markups = Partial<Record<WorkerType, number>>;
const MAX_MARKUP = 200;

/** The part of a contract that costing reads. */
export interface PricedContract {
  staffId: string;
  workerType: WorkerType;
  startsOn: string;
  endsOn: string | null;
  wageCents: number | null;
}

export interface DayLabour {
  day: string;
  minutes: number;
  /** Estimated cents with mark-up; null when hidden or when nobody on the day has a wage. */
  cents: number | null;
  /** People with a wage who work that day. */
  paidPeople: number;
}

export interface WeekLabour {
  from: string;
  to: string;
  /** Paid minutes planned for the week at the site, people and open shifts together. */
  minutes: number;
  /** Of those, minutes of open shifts: counted in hours, never in money. */
  openMinutes: number;
  /** Estimated cents with mark-up; null when hidden or when nobody has a wage. */
  cents: number | null;
  /** Paid minutes per position (shifts with a position only) and per kind of contract (shifts of someone with a contract). */
  positionMinutes: Record<string, number>;
  kindMinutes: Partial<Record<WorkerType, number>>;
  /** True when a total was left out because it covers too few people. */
  hidden: boolean;
  /** People with planned shifts and no wage written on the contract that runs: they are in the hours, not in the money. */
  noWage: number;
  paidPeople: number;
  days: DayLabour[];
}

/** The contract that runs on a day: the latest one that started by then and has not ended. */
function runningOn(contracts: readonly PricedContract[], staffId: string, day: string): PricedContract | undefined {
  return contracts
    .filter((c) => c.staffId === staffId && c.startsOn <= day && (c.endsOn == null || c.endsOn >= day))
    .sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0];
}

/**
 * The cost of a week of shifts. Pure: `shifts` are the week's rows, `showSmall` is whether a total over fewer than `MIN_PEOPLE`
 * paid people may be shown as money.
 */
export function labourCost(
  from: string,
  shifts: readonly (Pick<ShiftRow, "day" | "staff_id" | "start_min" | "end_min" | "break_min" | "removed"> & {
    position_id?: string | null;
  })[],
  contracts: readonly PricedContract[],
  markups: Markups,
  showSmall: boolean,
): WeekLabour {
  const to = addDays(from, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const perDay = new Map(days.map((d) => [d, { minutes: 0, cents: 0, paid: new Set<string>() }]));
  const week = { minutes: 0, openMinutes: 0, cents: 0, paid: new Set<string>() };
  const planned = new Set<string>();
  const unpaid = new Set<string>();
  const positionMinutes: Record<string, number> = {};
  const kindMinutes: Partial<Record<WorkerType, number>> = {};
  for (const r of shifts) {
    const d = perDay.get(r.day);
    if (r.removed || !d) continue;
    const minutes = Math.max(0, r.end_min - r.start_min - r.break_min);
    d.minutes += minutes;
    week.minutes += minutes;
    if (r.position_id) positionMinutes[r.position_id] = (positionMinutes[r.position_id] ?? 0) + minutes;
    if (!r.staff_id) {
      week.openMinutes += minutes;
      continue;
    }
    planned.add(r.staff_id);
    const c = runningOn(contracts, r.staff_id, r.day);
    if (c) kindMinutes[c.workerType] = (kindMinutes[c.workerType] ?? 0) + minutes;
    if (!c || c.wageCents == null) {
      unpaid.add(r.staff_id);
      continue;
    }
    const cents = (minutes / 60) * c.wageCents * (1 + (markups[c.workerType] ?? 0) / 100);
    d.cents += cents;
    d.paid.add(r.staff_id);
    week.cents += cents;
    week.paid.add(r.staff_id);
  }
  const money = (cents: number, paid: Set<string>) =>
    paid.size === 0 || (!showSmall && paid.size < MIN_PEOPLE) ? null : Math.round(cents);
  const total = money(week.cents, week.paid);
  return {
    from,
    to,
    minutes: week.minutes,
    openMinutes: week.openMinutes,
    cents: total,
    positionMinutes,
    kindMinutes,
    hidden: week.paid.size > 0 && total === null,
    // Someone who is in the hours but whose wage is nowhere: the figure is too low by them.
    noWage: [...unpaid].filter((id) => planned.has(id)).length,
    paidPeople: week.paid.size,
    days: days.map((day) => {
      const d = perDay.get(day)!;
      return { day, minutes: d.minutes, cents: money(d.cents, d.paid), paidPeople: d.paid.size };
    }),
  };
}

const KEY = "labour.markups";

/** The mark-ups a business typed, in percent per kind of contract; a kind with none is not in the answer. */
export async function getMarkups(scope: CompanyScope): Promise<Markups> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  try {
    const raw = JSON.parse(row?.value ?? "{}") as Record<string, unknown>;
    const out: Markups = {};
    for (const k of MARKUP_KINDS) {
      const v = raw[k];
      if (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= MAX_MARKUP) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Saves the whole set of mark-ups. A percent from 0 to 200; empty or 0 means none. */
export async function setMarkups(scope: CompanyScope, raw: unknown, now = Date.now()): Promise<Markups> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new InputError("Send a percentage for each kind of contract.", "markups");
  const out: Markups = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(MARKUP_KINDS as readonly string[]).includes(k)) throw new InputError("Choose the kinds of contract from the list.", "markups");
    if (v === null || v === "" || v === 0) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > MAX_MARKUP)
      throw new InputError(`A mark-up is a percentage from 0 to ${MAX_MARKUP}.`, k);
    if (v > 0) out[k as WorkerType] = Math.round(v * 10) / 10;
  }
  const value = JSON.stringify(out);
  await scope
    .insertInto("company_settings", { key: KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return out;
}

/*
 * The weekly budget of a site (plan phase 2, John 16 Dec): limits for the week at that site, all optional and all settable together:
 * hours for the site, an amount in cents, hours per position and hours per kind of contract. A limit only warns on screen: it never
 * blocks a shift or a publish. Kept in the company setting `labour.budget` as `{ [siteId]: SiteBudget }`.
 */
export interface SiteBudget {
  hours: number | null;
  cents: number | null;
  positions: Record<string, number>;
  kinds: Partial<Record<WorkerType, number>>;
}
export const NO_BUDGET: SiteBudget = { hours: null, cents: null, positions: {}, kinds: {} };
const BUDGET_KEY = "labour.budget";
const MAX_HOURS = 10000;
const MAX_CENTS = 100_000_000;

async function readBudgets(scope: CompanyScope): Promise<Record<string, SiteBudget>> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", BUDGET_KEY).executeTakeFirst();
  try {
    const raw = JSON.parse(row?.value ?? "{}") as Record<string, Partial<SiteBudget>>;
    const out: Record<string, SiteBudget> = {};
    for (const [site, b] of Object.entries(raw)) out[site] = { ...NO_BUDGET, ...b, positions: b.positions ?? {}, kinds: b.kinds ?? {} };
    return out;
  } catch {
    return {};
  }
}
export async function getSiteBudget(scope: CompanyScope, siteId: string): Promise<SiteBudget> {
  return (await readBudgets(scope))[siteId] ?? NO_BUDGET;
}

const hoursOrNone = (v: unknown, field: string): number | null => {
  if (v === null || v === undefined || v === "" || v === 0) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > MAX_HOURS)
    throw new InputError(`Hours a week are a number from 0 to ${MAX_HOURS}.`, field);
  return Math.round(v * 10) / 10;
};

/** Saves the whole budget of one site; empty boxes are no limit. */
export async function setSiteBudget(
  scope: CompanyScope,
  siteId: unknown,
  raw: Record<string, unknown>,
  now = Date.now(),
): Promise<SiteBudget> {
  if (typeof siteId !== "string" || !(await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst()))
    throw new InputError("Choose a site.", "siteId");
  const hours = hoursOrNone(raw.hours, "hours");
  let cents: number | null = null;
  if (raw.cents !== null && raw.cents !== undefined && raw.cents !== "" && raw.cents !== 0) {
    if (typeof raw.cents !== "number" || !Number.isInteger(raw.cents) || raw.cents < 0 || raw.cents > MAX_CENTS)
      throw new InputError("The amount is a sum of money, in whole cents.", "cents");
    cents = raw.cents;
  }
  const positions: Record<string, number> = {};
  const given = raw.positions ?? {};
  if (typeof given !== "object" || given === null || Array.isArray(given))
    throw new InputError("Send hours for each position.", "positions");
  const known = new Set((await scope.selectFrom("positions").select("id").execute()).map((p) => p.id));
  for (const [id, v] of Object.entries(given)) {
    const h = hoursOrNone(v, "positions");
    if (h === null) continue;
    if (!known.has(id)) throw new InputError("Choose the positions from the list.", "positions");
    positions[id] = h;
  }
  const kinds: Partial<Record<WorkerType, number>> = {};
  const givenKinds = raw.kinds ?? {};
  if (typeof givenKinds !== "object" || givenKinds === null || Array.isArray(givenKinds))
    throw new InputError("Send hours for each kind of contract.", "kinds");
  for (const [k, v] of Object.entries(givenKinds)) {
    if (!(MARKUP_KINDS as readonly string[]).includes(k)) throw new InputError("Choose the kinds of contract from the list.", "kinds");
    const h = hoursOrNone(v, "kinds");
    if (h !== null) kinds[k as WorkerType] = h;
  }
  const all = await readBudgets(scope);
  const next: SiteBudget = { hours, cents, positions, kinds };
  if (hours === null && cents === null && !Object.keys(positions).length && !Object.keys(kinds).length) delete all[siteId];
  else all[siteId] = next;
  const value = JSON.stringify(all);
  await scope
    .insertInto("company_settings", { key: BUDGET_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return all[siteId] ?? NO_BUDGET;
}

export interface Limit {
  limitMinutes: number;
  usedMinutes: number;
  over: boolean;
}
export interface BudgetStatus {
  hours: Limit | null;
  /** The amount limit; `usedCents` and `over` are null when the week's amount is left out for too few people. */
  money: { limitCents: number; usedCents: number | null; over: boolean | null } | null;
  positions: (Limit & { id: string })[];
  kinds: (Limit & { kind: WorkerType })[];
}
const limitOf = (hours: number, used: number): Limit => ({
  limitMinutes: Math.round(hours * 60),
  usedMinutes: used,
  over: used > Math.round(hours * 60),
});

export interface SalesStatus {
  /** The sales for the week (typed, else from the till), or null. */
  cents: number | null;
  source: "typed" | "till" | null;
  plannedPercent: number | null;
  /** From approved timesheets only; `approved` counts the approved sheets, so zero says why there is nothing to show. */
  worked: { cents: number | null; minutes: number; approved: number; percent: number | null };
}

/** How the planned week stands against the site's limits. Null when the site has none. */
export function budgetStatus(week: WeekLabour, b: SiteBudget): BudgetStatus | null {
  const positions = Object.entries(b.positions).map(([id, h]) => ({ id, ...limitOf(h, week.positionMinutes[id] ?? 0) }));
  const kinds = (Object.entries(b.kinds) as [WorkerType, number][]).map(([kind, h]) => ({
    kind,
    ...limitOf(h, week.kindMinutes[kind] ?? 0),
  }));
  if (b.hours === null && b.cents === null && !positions.length && !kinds.length) return null;
  return {
    hours: b.hours === null ? null : limitOf(b.hours, week.minutes),
    money:
      b.cents === null ? null : { limitCents: b.cents, usedCents: week.cents, over: week.cents === null ? null : week.cents > b.cents },
    positions,
    kinds,
  };
}

/*
 * Labour against sales (plan phase 3, John 16 Dec): the sales of a week are typed by hand, per site and Monday (L5), until our own till
 * supplies them. The share is labour over sales in percent, planned (the roster) and worked (approved timesheets only). Both stay
 * empty where the amount is left out for too few people, as in phase 1. Kept in the company setting `labour.sales`.
 */
const SALES_KEY = "labour.sales";
const MAX_SALES = 1_000_000_000;

async function readSales(scope: CompanyScope): Promise<Record<string, Record<string, number>>> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", SALES_KEY).executeTakeFirst();
  try {
    return JSON.parse(row?.value ?? "{}") as Record<string, Record<string, number>>;
  } catch {
    return {};
  }
}
export async function getWeekSales(scope: CompanyScope, siteId: string, from: string): Promise<number | null> {
  return (await readSales(scope))[siteId]?.[from] ?? null;
}
/** Types the sales of the week a day is in at one site, in whole cents; empty takes the figure away. */
export async function setWeekSales(
  scope: CompanyScope,
  siteId: unknown,
  day: unknown,
  cents: unknown,
  now = Date.now(),
): Promise<number | null> {
  if (typeof siteId !== "string" || !(await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst()))
    throw new InputError("Choose a site.", "siteId");
  const from = mondayOf(dayOf(day, "week"));
  let value: number | null = null;
  if (cents !== null && cents !== undefined && cents !== "") {
    if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 0 || cents > MAX_SALES)
      throw new InputError("The sales are a sum of money, in whole cents.", "cents");
    value = cents;
  }
  const all = await readSales(scope);
  const site = { ...(all[siteId] ?? {}) };
  if (value === null) delete site[from];
  else site[from] = value;
  if (Object.keys(site).length) all[siteId] = site;
  else delete all[siteId];
  const text = JSON.stringify(all);
  await scope
    .insertInto("company_settings", { key: SALES_KEY, value: text, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: text, updated_at: now }))
    .execute();
  return value;
}

/**
 * What our own till closed at a site in the week, refunds taken off, as printed (VAT included). Read from the `till.sale` events, which
 * is all there is to know of the till here: shift planning never imports the till or stock code. Null when the till sent nothing.
 */
export async function tillSales(scope: CompanyScope, siteId: string, from: string): Promise<number | null> {
  const events = await scope
    .selectFrom("events")
    .select("payload")
    .where("type", "=", "till.sale")
    .where("site_id", "=", siteId)
    .where("business_date", ">=", from)
    .where("business_date", "<=", addDays(from, 6))
    .where("training", "=", 0)
    .execute();
  if (!events.length) return null;
  let total = 0;
  for (const e of events) {
    try {
      const p = JSON.parse(e.payload) as { kind?: string; lines?: { totalCents?: number }[] };
      const sign = p.kind === "refund" ? -1 : 1;
      for (const l of p.lines ?? []) if (typeof l.totalCents === "number") total += sign * l.totalCents;
    } catch {
      continue;
    }
  }
  return total;
}

/** Labour as a share of sales in percent with one decimal; null without sales or without an amount. */
export const shareOf = (cents: number | null, sales: number | null): number | null =>
  cents === null || sales === null || sales <= 0 ? null : Math.round((cents / sales) * 1000) / 10;

/** What the approved timesheets of the week cost at one site: worked minutes of each session, same wages and mark-ups as the plan. */
export async function workedLabour(
  scope: CompanyScope,
  from: string,
  opts: { siteId: string; showSmall: boolean },
  contracts: readonly PricedContract[],
  markups: Markups,
): Promise<{ cents: number | null; minutes: number; approved: number }> {
  let minutes = 0;
  let cents = 0;
  let approved = 0;
  const paid = new Set<string>();
  for (const sheet of await timesheetsOfWeek(scope, from)) {
    if (sheet.status !== "approved") continue;
    approved += 1;
    for (const line of sheet.lines) {
      for (const sess of line.sessions) {
        if (sess.siteId !== opts.siteId) continue;
        minutes += sess.workedMin;
        const c = runningOn(contracts, sheet.staffId, line.day);
        if (!c || c.wageCents == null) continue;
        cents += (sess.workedMin / 60) * c.wageCents * (1 + (markups[c.workerType] ?? 0) / 100);
        paid.add(sheet.staffId);
      }
    }
  }
  const hidden = paid.size === 0 || (!opts.showSmall && paid.size < MIN_PEOPLE);
  return { cents: hidden ? null : Math.round(cents), minutes, approved };
}

/** The week a day is in at one site, costed from the working roster. */
export async function weekLabour(
  scope: CompanyScope,
  day: string,
  opts: {
    siteId: string;
    showSmall: boolean;
    /** Only these people (a team): no open shifts, no limits and no sales share, which belong to the whole site. */ staffIds?:
      readonly string[] | null;
  },
): Promise<WeekLabour & { budget: BudgetStatus | null; sales: SalesStatus }> {
  const from = mondayOf(day);
  const to = addDays(from, 6);
  const every = await shiftRows(scope, { from, to, siteId: opts.siteId });
  const shifts = opts.staffIds ? every.filter((r) => r.staff_id !== null && opts.staffIds!.includes(r.staff_id)) : every;
  const ids = [...new Set(shifts.map((s) => s.staff_id).filter((x): x is string => x !== null))];
  const contracts: PricedContract[] = ids.length
    ? (
        await scope
          .selectFrom("employment_contracts")
          .select(["staff_id", "worker_type", "starts_on", "ends_on", "hourly_wage_cents"])
          .where("staff_id", "in", ids)
          .execute()
      ).map((c) => ({
        staffId: c.staff_id,
        workerType: c.worker_type,
        startsOn: c.starts_on,
        endsOn: c.ends_on,
        wageCents: c.hourly_wage_cents,
      }))
    : [];
  const markups = await getMarkups(scope);
  const week = labourCost(from, shifts, contracts, markups, opts.showSmall);
  if (opts.staffIds)
    return {
      ...week,
      budget: null,
      sales: { cents: null, source: null, plannedPercent: null, worked: { cents: null, minutes: 0, approved: 0, percent: null } },
    };
  // What was typed wins; without it, what the till closed that week.
  const typedSales = await getWeekSales(scope, opts.siteId, from);
  const salesCents = typedSales ?? (await tillSales(scope, opts.siteId, from));
  // Worked cost needs every contract of the people who clocked in, not only those on the planned shifts.
  const allContracts: PricedContract[] = (
    await scope
      .selectFrom("employment_contracts")
      .select(["staff_id", "worker_type", "starts_on", "ends_on", "hourly_wage_cents"])
      .execute()
  ).map((c) => ({
    staffId: c.staff_id,
    workerType: c.worker_type,
    startsOn: c.starts_on,
    endsOn: c.ends_on,
    wageCents: c.hourly_wage_cents,
  }));
  const worked = await workedLabour(scope, from, opts, allContracts, markups);
  return {
    ...week,
    budget: budgetStatus(week, await getSiteBudget(scope, opts.siteId)),
    sales: {
      cents: salesCents,
      source: typedSales !== null ? ("typed" as const) : salesCents !== null ? ("till" as const) : null,
      plannedPercent: shareOf(week.cents, salesCents),
      worked: { cents: worked.cents, minutes: worked.minutes, approved: worked.approved, percent: shareOf(worked.cents, salesCents) },
    },
  };
}
