import type { CompanyScope } from "@foodcost/db";

/*
 * Whom a planner may plan shifts for (ADR 0027). The planner's roles add up to a reach: everyone, or the people whose
 * positions are all on a list, at the sites on another list (none listed: every site). The server asks here before it lets
 * a planner make, move, take off, publish or answer anything about a shift or a person; the database rule is per business,
 * so this check lives in the routes' calls, not in the tables.
 */
export interface Reach {
  all: boolean;
  positions: readonly string[];
  sites: readonly string[];
  /** Also the people who report to the holder (ADR 0036). Their ids are in `teamIds`, put there by `withTeam`. */
  team?: boolean;
  teamIds?: readonly string[];
}

/**
 * The people who report to someone, through every level, by the links that carry the `plan` authority (a main manager has
 * them all). Never the person themselves, and a loop in the links stops at once.
 */
export async function planTeamOf(scope: CompanyScope, managerId: string): Promise<string[]> {
  return reportsOf(scope, managerId, "plan");
}

/**
 * The people who report to someone, through every level: by every link, or, with `authority`, by the links that carry it
 * (a main manager has them all). Never the person themselves, and a loop in the links stops at once.
 */
export async function reportsOf(scope: CompanyScope, managerId: string, authority?: string): Promise<string[]> {
  const rows = await scope.selectFrom("staff_managers").select(["staff_id", "manager_id", "main", "authorities"]).execute();
  const planning = rows.filter((r) => !authority || r.main === 1 || r.authorities.includes(`"${authority}"`));
  const seen = new Set<string>([managerId]);
  let frontier = [managerId];
  for (let depth = 0; depth < 12 && frontier.length; depth++) {
    const next: string[] = [];
    for (const r of planning) {
      if (!frontier.includes(r.manager_id) || seen.has(r.staff_id)) continue;
      next.push(r.staff_id);
      seen.add(r.staff_id);
    }
    frontier = next;
  }
  seen.delete(managerId);
  return [...seen];
}

/** The people who report to the person behind a login, through every level (none when the login has no staff row). */
export async function myTeamIds(scope: CompanyScope, userId: string): Promise<string[]> {
  const me = await scope.selectFrom("staff").select("id").where("user_id", "=", userId).executeTakeFirst();
  return me ? reportsOf(scope, me.id) : [];
}

/**
 * Whose timesheets a person may approve through the manager links (ADR 0036): the people who report to them, through every
 * level, by the links that carry the `timesheets` authority. Null when nobody reports to them at all: no hierarchy is set up
 * around them, so nothing narrows what their switch allows.
 */
export async function timesheetTeamOf(scope: CompanyScope, userId: string): Promise<string[] | null> {
  const me = await scope.selectFrom("staff").select("id").where("user_id", "=", userId).executeTakeFirst();
  if (!me || (await reportsOf(scope, me.id)).length === 0) return null;
  return reportsOf(scope, me.id, "timesheets");
}

/** A reach with the holder's team filled in, when the reach has one: the person is found from their login. */
export async function withTeam(scope: CompanyScope, reach: Reach, userId: string): Promise<Reach> {
  if (reach.all || !reach.team) return reach;
  const me = await scope.selectFrom("staff").select("id").where("user_id", "=", userId).executeTakeFirst();
  return { ...reach, teamIds: me ? await planTeamOf(scope, me.id) : [] };
}

/** What a shift is, for the reach: where, in which position, for whom (none: an open shift). */
export interface Target {
  siteId?: string | null;
  positionId?: string | null;
  staffId?: string | null;
}

/** The positions a person can do. */
async function positionsOf(scope: CompanyScope, staffId: string): Promise<string[]> {
  const rows = await scope.selectFrom("staff_positions").select("position_id").where("staff_id", "=", staffId).execute();
  return rows.map((r) => r.position_id);
}

/** Whether a person is in reach: they have positions, and every one is on the list. */
export async function personInReach(scope: CompanyScope, reach: Reach, staffId: string): Promise<boolean> {
  if (reach.all) return true;
  if (reach.team && reach.teamIds?.includes(staffId)) return true;
  const mine = await positionsOf(scope, staffId);
  return mine.length > 0 && mine.every((p) => reach.positions.includes(p));
}

/**
 * Whether a planner may plan this. The site must be one they plan at; a named person must be in reach; a position named
 * must be on the list; an open shift needs its position on the list.
 */
export async function mayPlan(scope: CompanyScope, reach: Reach, t: Target): Promise<boolean> {
  if (reach.all) return true;
  if (t.siteId && reach.sites.length > 0 && !reach.sites.includes(t.siteId)) return false;
  if (t.staffId && reach.team && reach.teamIds?.includes(t.staffId)) return true;
  if (t.positionId && !reach.positions.includes(t.positionId)) return false;
  if (t.staffId) return personInReach(scope, reach, t.staffId);
  return !!t.positionId;
}
