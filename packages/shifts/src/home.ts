import type { CompanyScope } from "@foodcost/db";
import { clockEvents, clockStatus, sessionMinutes, sessionsOf, type ClockStatus } from "./clock.ts";
import { contractOn, studentHours } from "./checks.ts";
import { WORKER_KIND } from "./findings.ts";
import { rulesOf } from "./rules.ts";
import { localOf } from "./local.ts";
import { forStaff, type Told } from "./shifts.ts";
import { toldShifts } from "./publish.ts";
import { addDays, mondayOf } from "./time.ts";

/*
 * What the Home screen shows one person about themselves (plan "Home tab dashboard", phase 1): the next shift
 * they were told, what the clock says now, and the hours they clocked this week, month and year. Everything is
 * read for one staff record; nothing here takes a person from the request. Hours are what the clock says, with a
 * manager's corrections, whether or not the week is approved yet: `unapprovedMin` says how much of it still waits.
 */
export interface HomeHours {
  workedMin: number;
  /** Part of `workedMin` in weeks a manager has not approved yet. */
  unapprovedMin: number;
}
/** A student's year against the limit: hours clocked and hours at other employers, and what is planned ahead. */
export interface StudentCounter {
  year: number;
  limit: number;
  /** Every started hour of a clocked session, as the roster counts a shift. */
  clockedHours: number;
  /** Hours already used with other employers, entered by a planner. */
  elsewhereHours: number;
  /** Published shifts still to come that have not been clocked. */
  plannedHours: number;
  /** Used and planned together are past the warning point (and the limit is not accepted to be passed). */
  warn: boolean;
  over: boolean;
}
/** An extra's days this year against the days allowed for one person. */
export interface ExtraCounter {
  year: number;
  days: number;
  limit: number;
}
export interface MyHome {
  student: StudentCounter | null;
  extra: ExtraCounter | null;
  next: (Told & { id: string; siteName: string }) | null;
  clock: Pick<ClockStatus, "status" | "since" | "todayMin">;
  week: HomeHours & { from: string; to: string; plannedMin: number };
  month: HomeHours & { from: string };
  year: HomeHours & { year: number };
}

export async function myHome(
  scope: CompanyScope,
  staffId: string,
  opts: { today: string; now?: number; country?: string },
): Promise<MyHome> {
  const now = opts.now ?? Date.now();
  const today = opts.today;
  const weekFrom = mondayOf(today);
  const weekTo = addDays(weekFrom, 6);
  const monthFrom = `${today.slice(0, 7)}-01`;
  const yearFrom = `${today.slice(0, 4)}-01-01`;
  const first = weekFrom < yearFrom ? weekFrom : yearFrom;
  const last = weekTo > `${today.slice(0, 4)}-12-31` ? weekTo : `${today.slice(0, 4)}-12-31`;

  const sessions = sessionsOf(await clockEvents(scope, { from: addDays(first, -1), to: addDays(last, 1), staffId })).filter(
    (s) => s.staffId === staffId && s.day >= first && s.day <= last,
  );
  const approved = new Set(
    (
      await scope
        .selectFrom("timesheets")
        .select("week_start")
        .where("staff_id", "=", staffId)
        .where("status", "=", "approved")
        .where("week_start", ">=", mondayOf(first))
        .execute()
    ).map((r) => r.week_start),
  );
  const total = (from: string, to: string): HomeHours => {
    let workedMin = 0;
    let unapprovedMin = 0;
    for (const s of sessions) {
      if (s.day < from || s.day > to) continue;
      const m = sessionMinutes(s, now);
      workedMin += m;
      if (!approved.has(mondayOf(s.day))) unapprovedMin += m;
    }
    return { workedMin, unapprovedMin };
  };

  const sites = new Map(
    (await scope.selectFrom("sites").select(["id", "name", "time_zone"]).execute()).map((s) => [s.id, { name: s.name, zone: s.time_zone }]),
  );
  const told = await toldShifts(scope, {
    from: first < addDays(today, -1) ? first : addDays(today, -1),
    to: addDays(today, 60) > last ? addDays(today, 60) : last,
    staffId,
  });
  const plannedMin = told.filter((t) => t.day >= weekFrom && t.day <= weekTo).reduce((n, t) => n + (t.endMin - t.startMin - t.breakMin), 0);
  // The next shift is the first one that has not ended on its own site's wall clock.
  const upcoming = told.find((t) => {
    const site = sites.get(t.siteId);
    if (!site) return false;
    const l = localOf(now, site.zone);
    return t.day > l.day || (t.day === l.day && t.endMin > l.minute) || (t.day === addDays(l.day, -1) && t.endMin > 1440 + l.minute);
  });
  const status = await clockStatus(scope, staffId, now);
  const counters = await myCounters(scope, staffId, { today, now, country: opts.country, sessions, told });
  return {
    ...counters,
    next: upcoming ? { ...forStaff(upcoming), id: upcoming.id, siteName: sites.get(upcoming.siteId)?.name ?? "" } : null,
    clock: { status: status.status, since: status.since, todayMin: status.todayMin },
    week: { ...total(weekFrom, weekTo), from: weekFrom, to: weekTo, plannedMin },
    month: { ...total(monthFrom, today.slice(0, 7) + "-31"), from: monthFrom },
    year: { ...total(yearFrom, `${today.slice(0, 4)}-12-31`), year: Number(today.slice(0, 4)) },
  };
}

/**
 * The student and extra counters of one person (decision D2): the hours of a student are what was clocked plus what they used with
 * other employers, and shifts still to come are shown apart. Only the person's own contracts, clock times and published
 * shifts are read, never a draft and never anyone else's. Nothing here is a filing: the limits are the rules in `rules.ts`.
 */
async function myCounters(
  scope: CompanyScope,
  staffId: string,
  input: {
    today: string;
    now: number;
    country?: string;
    sessions: ReturnType<typeof sessionsOf>;
    told: Awaited<ReturnType<typeof toldShifts>>;
  },
): Promise<{ student: StudentCounter | null; extra: ExtraCounter | null }> {
  const rules = input.country ? rulesOf(input.country) : null;
  if (!rules) return { student: null, extra: null };
  const year = Number(input.today.slice(0, 4));
  const yearFrom = `${year}-01-01`;
  const yearTo = `${year}-12-31`;
  const contracts = (
    await scope
      .selectFrom("employment_contracts")
      .select(["worker_type", "starts_on", "ends_on"])
      .where("staff_id", "=", staffId)
      .orderBy("starts_on", "desc")
      .execute()
  ).map((c) => ({ kind: WORKER_KIND[c.worker_type] ?? "fixed", startsOn: c.starts_on, endsOn: c.ends_on }));
  const inYear = (kind: string) =>
    contracts.some((c) => c.kind === kind && c.startsOn <= yearTo && (c.endsOn == null || c.endsOn >= yearFrom));
  const kindOn = (day: string) => contractOn(contracts, day)?.kind ?? null;
  const mine = input.sessions.filter((s) => s.day >= yearFrom && s.day <= yearTo);
  const shifts = input.told.filter((t) => t.day >= yearFrom && t.day <= yearTo);

  let student: StudentCounter | null = null;
  const row = await scope
    .selectFrom("student_years")
    .select(["hours_elsewhere", "ordinary"])
    .where("staff_id", "=", staffId)
    .where("year", "=", year)
    .executeTakeFirst();
  if (inYear("student") || row) {
    const limit = rules("student.hoursPerYear", input.today);
    const clockedIds = new Set(mine.map((s) => s.shiftId).filter(Boolean));
    const clockedHours = mine
      .filter((s) => kindOn(s.day) === "student")
      .reduce((n, s) => n + Math.ceil(sessionMinutes(s, input.now) / 60), 0);
    const plannedHours = shifts
      .filter((t) => t.day >= input.today && kindOn(t.day) === "student" && !clockedIds.has(t.id))
      .reduce((n, t) => n + studentHours(t), 0);
    const elsewhereHours = row ? Number(row.hours_elsewhere) : 0;
    const total = clockedHours + elsewhereHours + plannedHours;
    const accepted = row?.ordinary === 1;
    student = {
      year,
      limit,
      clockedHours,
      elsewhereHours,
      plannedHours,
      over: !accepted && total > limit,
      warn: !accepted && total <= limit && total >= (limit * rules("student.warnPercent", input.today)) / 100,
    };
  }
  let extra: ExtraCounter | null = null;
  if (inYear("extra")) {
    const days = new Set([...mine.map((s) => s.day), ...shifts.map((t) => t.day)].filter((d) => kindOn(d) === "extra"));
    extra = { year, days: days.size, limit: rules("extra.daysPerPerson", input.today) };
  }
  return { student, extra };
}
