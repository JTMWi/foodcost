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
  if (t.positionId && !reach.positions.includes(t.positionId)) return false;
  if (t.staffId) return personInReach(scope, reach, t.staffId);
  return !!t.positionId;
}
