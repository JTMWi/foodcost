import { InputError, type CompanyScope, type WorkerType } from "@foodcost/db";
import { shiftRows, type ShiftRow } from "./shifts.ts";
import { addDays, mondayOf } from "./time.ts";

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
  shifts: readonly Pick<ShiftRow, "day" | "staff_id" | "start_min" | "end_min" | "break_min" | "removed">[],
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
  for (const r of shifts) {
    const d = perDay.get(r.day);
    if (r.removed || !d) continue;
    const minutes = Math.max(0, r.end_min - r.start_min - r.break_min);
    d.minutes += minutes;
    week.minutes += minutes;
    if (!r.staff_id) {
      week.openMinutes += minutes;
      continue;
    }
    planned.add(r.staff_id);
    const c = runningOn(contracts, r.staff_id, r.day);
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

/** The week a day is in at one site, costed from the working roster. */
export async function weekLabour(scope: CompanyScope, day: string, opts: { siteId: string; showSmall: boolean }): Promise<WeekLabour> {
  const from = mondayOf(day);
  const to = addDays(from, 6);
  const shifts = await shiftRows(scope, { from, to, siteId: opts.siteId });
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
  return labourCost(from, shifts, contracts, await getMarkups(scope), opts.showSmall);
}
