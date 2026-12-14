import { ConflictError, InputError, type CompanyScope } from "@foodcost/db";
import {
  CHECKS,
  contractOn,
  runChecks,
  studentHours,
  workedMinutes,
  type CheckContract,
  type CheckId,
  type CheckPerson,
  type CheckShift,
  type Finding,
  type WorkerKind,
} from "./checks.ts";
import { declaredShiftIds } from "./dimona.ts";
import { publish, type Published } from "./publish.ts";
import { rulesOf } from "./rules.ts";
import { readTold, rangeOf, toldOf, type ShiftRow } from "./shifts.ts";
import { mondayOf } from "./time.ts";

/*
 * The checks on the roster as it is in the database: loads what `runChecks` needs, keeps who let a blocked
 * shift through, and stops a publish while a block stands. A business in a country without a rule set gets no
 * findings and publishes as before.
 */
/** The worker kind a contract's code stands for. */
export const WORKER_KIND: Record<string, WorkerKind> = { OTH: "fixed", STU: "student", FLX: "flexi", EXT: "extra" };
export interface Override {
  reason: string;
  by: string | null;
  at: number;
  checks: string[];
}
export function readOverride(json: string | null): Override | null {
  if (!json) return null;
  try {
    const o = JSON.parse(json) as Override;
    return Array.isArray(o.checks) && typeof o.reason === "string" ? o : null;
  } catch {
    return null;
  }
}

/** What is known about every person the checks may meet. */
export async function checkPeople(scope: CompanyScope): Promise<CheckPerson[]> {
  const staff = await scope.selectFrom("staff").select(["id", "display_name", "birth_date"]).execute();
  const contracts = await scope
    .selectFrom("employment_contracts")
    .select(["staff_id", "worker_type", "starts_on", "ends_on", "weekly_minutes", "written", "via_agency", "variable_roster"])
    .orderBy("starts_on", "desc")
    .execute();
  const documents = await scope.selectFrom("staff_documents").select(["staff_id", "kind", "valid_from", "valid_to"]).execute();
  const years = await scope.selectFrom("student_years").select(["staff_id", "year", "hours_elsewhere", "ordinary"]).execute();
  return staff.map((p) => ({
    id: p.id,
    name: p.display_name,
    birthDate: p.birth_date,
    contracts: contracts
      .filter((c) => c.staff_id === p.id)
      .map((c): CheckContract => ({
        kind: WORKER_KIND[c.worker_type] ?? "fixed",
        startsOn: c.starts_on,
        endsOn: c.ends_on,
        weeklyMinutes: c.weekly_minutes,
        written: c.written === 1,
        viaAgency: c.via_agency === 1,
        variableRoster: c.variable_roster === 1,
      })),
    documents: documents.filter((d) => d.staff_id === p.id).map((d) => ({ kind: d.kind, from: d.valid_from, to: d.valid_to })),
    studentYears: years
      .filter((y) => y.staff_id === p.id)
      .map((y) => ({ year: Number(y.year), hoursElsewhere: Number(y.hours_elsewhere), ordinary: y.ordinary === 1 })),
  }));
}

const SHIFT_COLUMNS = [
  "id",
  "site_id",
  "position_id",
  "staff_id",
  "day",
  "start_min",
  "end_min",
  "break_min",
  "note",
  "series_id",
  "told",
  "removed",
  "override",
] as const;
/** The working roster of the whole business in the years these days touch, as the checks read it. */
export async function checkShifts(scope: CompanyScope, from: string, to: string): Promise<CheckShift[]> {
  // A week before and after the year, so rest around New Year is seen too.
  const rows = await scope
    .selectFrom("shifts")
    .select(SHIFT_COLUMNS)
    .where("day", ">=", `${Number(from.slice(0, 4)) - 1}-12-20`)
    .where("day", "<=", `${Number(to.slice(0, 4)) + 1}-01-10`)
    .where("removed", "=", 0)
    .execute();
  const declared = await declaredShiftIds(scope, from, to);
  return rows.map((r) => {
    const now = toldOf(r as unknown as ShiftRow);
    const told = readTold(r.told);
    return {
      id: r.id,
      staffId: r.staff_id,
      siteId: r.site_id,
      day: r.day,
      startMin: r.start_min,
      endMin: r.end_min,
      breakMin: Number(r.break_min),
      toldAsIs: told !== null && JSON.stringify(told) === JSON.stringify(now),
      overridden: readOverride(r.override)?.checks ?? [],
      ...(r.day >= from && r.day <= to ? { declared: declared.has(r.id) } : {}),
    };
  });
}

/** The checks a business switched off (company setting `roster.checksOff`, a JSON list of check ids). */
const OFF_KEY = "roster.checksOff";
const isCheck = (id: unknown): id is CheckId => typeof id === "string" && Object.hasOwn(CHECKS, id);
export async function checksOff(scope: CompanyScope): Promise<CheckId[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", OFF_KEY).executeTakeFirst();
  try {
    const list = JSON.parse(row?.value ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter(isCheck) : [];
  } catch {
    return [];
  }
}
/** Switches checks off for the business: the whole list at once; an empty list switches every check on again. */
export async function setChecksOff(scope: CompanyScope, raw: unknown, now = Date.now()): Promise<CheckId[]> {
  if (!Array.isArray(raw) || !raw.every(isCheck)) throw new InputError("Choose the checks from the list.", "off");
  const off = [...new Set(raw)].sort();
  const value = JSON.stringify(off);
  await scope
    .insertInto("company_settings", { key: OFF_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return off;
}

/**
 * True when the business hides the Dimona list (company setting `apps.dimona` = "0", back office, Apps). Then
 * nothing asks for a declaration: no reminder, and the check for a shift without one says nothing.
 */
export async function dimonaHidden(scope: CompanyScope): Promise<boolean> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", "apps.dimona").executeTakeFirst();
  return row?.value === "0";
}

export interface Checked {
  /** False for a country without a rule set: nothing was checked. */
  checked: boolean;
  findings: Finding[];
  /** Shifts that stop a publish: blocked and not let through. */
  blocked: number;
}
export async function findingsFor(
  scope: CompanyScope,
  opts: { country: string; from: string; to: string; siteId?: string | null; today: string },
): Promise<Checked> {
  const rules = rulesOf(opts.country);
  if (!rules) return { checked: false, findings: [], blocked: 0 };
  const sites = await scope.selectFrom("sites").select(["has_registered_till"]).where("archived_at", "is", null).execute();
  const findings = runChecks({
    rules,
    country: opts.country,
    shifts: await checkShifts(scope, opts.from, opts.to),
    people: await checkPeople(scope),
    from: opts.from,
    to: opts.to,
    siteId: opts.siteId ?? null,
    today: opts.today,
    registeredTill: sites.length > 0 && sites.every((s) => s.has_registered_till === 1),
    off: [...(await checksOff(scope)), ...((await dimonaHidden(scope)) ? (["dimona_unfiled"] as CheckId[]) : [])],
  });
  const blocked = new Set(findings.filter((f) => f.level === "block" && !f.overridden).map((f) => f.shiftId)).size;
  return { checked: true, findings, blocked };
}

/**
 * An owner or admin lets a blocked shift through, with a reason that is kept on the shift and in the events.
 * It covers the blocks the shift has now: a new kind of block later stops it again.
 */
export async function overrideShift(
  scope: CompanyScope,
  input: { shiftId: string; reason?: unknown; country: string; today: string; userId: string | null },
  now = Date.now(),
): Promise<Override> {
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 5) throw new InputError("Write why this shift may go ahead: the reason is kept.", "reason");
  const shift = await scope
    .selectFrom("shifts")
    .select(["id", "site_id", "day", "override"])
    .where("id", "=", input.shiftId)
    .executeTakeFirst();
  if (!shift) throw new InputError("That shift isn't on the roster any more.", "shiftId");
  const { findings } = await findingsFor(scope, { country: input.country, from: shift.day, to: shift.day, today: input.today });
  const blocks = findings.filter((f) => f.shiftId === shift.id && f.level === "block").map((f) => f.check as string);
  if (blocks.length === 0) throw new InputError("Nothing blocks this shift, so there is nothing to let through.", "shiftId");
  const override: Override = { reason: reason.slice(0, 500), by: input.userId, at: now, checks: [...new Set(blocks)].sort() };
  await scope
    .updateTable("shifts")
    .set({ override: JSON.stringify(override) })
    .where("id", "=", shift.id)
    .execute();
  await scope
    .insertInto("events", {
      id: crypto.randomUUID(),
      site_id: shift.site_id,
      device_id: null,
      device_seq: null,
      user_id: input.userId,
      type: "roster.override",
      business_date: shift.day,
      training: 0,
      payload: JSON.stringify({ shiftId: shift.id, ...override }),
      at: now,
      recorded_at: now,
    })
    .execute();
  return override;
}
/** Takes the let-through off again: the shift is blocked as before. */
export async function clearOverride(scope: CompanyScope, shiftId: string): Promise<void> {
  await scope.updateTable("shifts").set({ override: null }).where("id", "=", shiftId).execute();
}
/** The reasons kept on the shifts of these days. */
export async function overridesBetween(scope: CompanyScope, from: string, to: string): Promise<(Override & { shiftId: string })[]> {
  const rows = await scope
    .selectFrom("shifts")
    .select(["id", "override"])
    .where("day", ">=", from)
    .where("day", "<=", to)
    .where("override", "is not", null)
    .execute();
  return rows.flatMap((r) => {
    const o = readOverride(r.override);
    return o ? [{ shiftId: r.id, ...o }] : [];
  });
}

/** Publishes, unless a shift of these days at this site is blocked and nobody let it through. */
export async function publishChecked(
  scope: CompanyScope,
  input: { siteId?: unknown; from?: unknown; to?: unknown; only?: readonly string[] },
  by: { userId: string | null; country: string; today: string; productName?: string },
  now = Date.now(),
): Promise<Published> {
  const siteId = input.siteId == null || input.siteId === "" ? null : String(input.siteId);
  if (siteId) {
    const { from, to } = rangeOf(input.from, input.to);
    const checked = await findingsFor(scope, { country: by.country, from, to, siteId, today: by.today });
    // Publishing only some shifts: what blocks other shifts of those days is not in the way.
    const only = input.only ? new Set(input.only) : null;
    const blocked = only
      ? new Set(checked.findings.filter((f) => f.level === "block" && !f.overridden && only.has(f.shiftId)).map((f) => f.shiftId)).size
      : checked.blocked;
    if (blocked > 0)
      throw new ConflictError(
        blocked === 1
          ? "1 shift is blocked by a check. Change it, or have an owner or admin let it through with a reason; then publish."
          : `${blocked} shifts are blocked by a check. Change them, or have an owner or admin let them through with a reason; then publish.`,
      );
  }
  return publish(scope, input, by, now);
}

/* ---- counters ---- */

export interface Counters {
  year: number;
  students: { staffId: string; name: string; planned: number; elsewhere: number; total: number; limit: number; ordinary: boolean }[];
  extras: { staffId: string; name: string; days: number; limit: number }[];
  extraDays: { days: number; limit: number };
  overtime: { staffId: string; name: string; minutes: number; limitMinutes: number }[];
}
/** Where everyone stands in a year, from the working roster: student hours, extras' days, hours above contract. */
export async function counters(scope: CompanyScope, opts: { country: string; year: number }): Promise<Counters | null> {
  const rules = rulesOf(opts.country);
  if (!rules) return null;
  const day = `${opts.year}-12-31`;
  const people = await checkPeople(scope);
  const shifts = (await checkShifts(scope, `${opts.year}-01-01`, day)).filter((s) => s.staffId && s.day.startsWith(`${opts.year}-`));
  const sites = await scope.selectFrom("sites").select(["has_registered_till"]).where("archived_at", "is", null).execute();
  const till = sites.length > 0 && sites.every((s) => s.has_registered_till === 1);
  const out: Counters = {
    year: opts.year,
    students: [],
    extras: [],
    extraDays: { days: 0, limit: rules("extra.daysPerBusiness", day) },
    overtime: [],
  };
  for (const p of people) {
    const mine = shifts.filter((s) => s.staffId === p.id);
    const of = (kind: WorkerKind) => mine.filter((s) => contractOn(p.contracts, s.day)?.kind === kind);
    const year = p.studentYears.find((y) => y.year === opts.year);
    const student = of("student");
    if (student.length > 0 || year) {
      const planned = student.reduce((n, s) => n + studentHours(s), 0);
      const elsewhere = year?.hoursElsewhere ?? 0;
      out.students.push({
        staffId: p.id,
        name: p.name,
        planned,
        elsewhere,
        total: planned + elsewhere,
        limit: rules("student.hoursPerYear", day),
        ordinary: year?.ordinary ?? false,
      });
    }
    const extraDays = new Set(of("extra").map((s) => s.day)).size;
    if (extraDays > 0) out.extras.push({ staffId: p.id, name: p.name, days: extraDays, limit: rules("extra.daysPerPerson", day) });
    out.extraDays.days += extraDays;
    const weeks = new Map<string, { minutes: number; contract: number }>();
    for (const s of of("fixed")) {
      const contract = contractOn(p.contracts, s.day)!.weeklyMinutes;
      if (contract === null) continue;
      const w = weeks.get(mondayOf(s.day)) ?? { minutes: 0, contract };
      w.minutes += workedMinutes(s);
      weeks.set(mondayOf(s.day), w);
    }
    const over = [...weeks.values()].reduce((n, w) => n + Math.max(0, w.minutes - w.contract), 0);
    if (over > 0)
      out.overtime.push({
        staffId: p.id,
        name: p.name,
        minutes: over,
        limitMinutes: rules(till ? "overtime.hoursPerYearRegisteredTill" : "overtime.hoursPerYear", day) * 60,
      });
  }
  for (const list of [out.students, out.extras, out.overtime] as { name: string }[][]) list.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
export { CHECKS };
