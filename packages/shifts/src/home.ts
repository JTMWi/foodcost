import type { CompanyScope } from "@foodcost/db";
import { clockEvents, clockStatus, sessionMinutes, sessionsOf, type ClockStatus } from "./clock.ts";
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
export interface MyHome {
  next: (Told & { id: string; siteName: string }) | null;
  clock: Pick<ClockStatus, "status" | "since" | "todayMin">;
  week: HomeHours & { from: string; to: string; plannedMin: number };
  month: HomeHours & { from: string };
  year: HomeHours & { year: number };
}

export async function myHome(scope: CompanyScope, staffId: string, opts: { today: string; now?: number }): Promise<MyHome> {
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
  const told = await toldShifts(scope, { from: addDays(today, -1), to: addDays(today, 60), staffId });
  const plannedMin = told.filter((t) => t.day >= weekFrom && t.day <= weekTo).reduce((n, t) => n + (t.endMin - t.startMin - t.breakMin), 0);
  // The next shift is the first one that has not ended on its own site's wall clock.
  const upcoming = told.find((t) => {
    const site = sites.get(t.siteId);
    if (!site) return false;
    const l = localOf(now, site.zone);
    return t.day > l.day || (t.day === l.day && t.endMin > l.minute) || (t.day === addDays(l.day, -1) && t.endMin > 1440 + l.minute);
  });
  const status = await clockStatus(scope, staffId, now);
  return {
    next: upcoming ? { ...forStaff(upcoming), id: upcoming.id, siteName: sites.get(upcoming.siteId)?.name ?? "" } : null,
    clock: { status: status.status, since: status.since, todayMin: status.todayMin },
    week: { ...total(weekFrom, weekTo), from: weekFrom, to: weekTo, plannedMin },
    month: { ...total(monthFrom, today.slice(0, 7) + "-31"), from: monthFrom },
    year: { ...total(yearFrom, `${today.slice(0, 4)}-12-31`), year: Number(today.slice(0, 4)) },
  };
}
