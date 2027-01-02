import { sql } from "kysely";
import type { Db } from "@foodcost/db";
import { accessFor, loadStoredRoles, rolesOf, type PlanReach } from "./access.ts";

/** Display names of people who are members of a company; ids of others are left out. */
export async function memberNames(db: Db, companyId: string, userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)].slice(0, 500);
  if (!ids.length) return new Map();
  const { rows } = await sql<{ id: string; name: string }>`
    select u.id, u.name from memberships m join users u on u.id = m."userId"
    where m."organizationId" = ${companyId} and u.id in (${sql.join(ids)})`.execute(db.kysely);
  return new Map(rows.map((r) => [r.id, r.name]));
}

export interface Login {
  userId: string;
  name: string;
  email: string;
}
/** Everyone who can sign in to a company, by name: for linking a staff record to its login. */
export async function listLogins(db: Db, companyId: string): Promise<Login[]> {
  const { rows } = await sql<{ id: string; name: string; email: string }>`
    select u.id, u.name, u.email from memberships m join users u on u.id = m."userId"
    where m."organizationId" = ${companyId} order by u.name, u.id limit 500`.execute(db.kysely);
  return rows.map((r) => ({ userId: r.id, name: r.name, email: r.email }));
}

/** Someone who plans the roster, and whom they plan for. */
export interface Planner {
  userId: string;
  reach: PlanReach;
  /** Whether they may also publish: a swap is answered by publishing the moved shifts. */
  publishes: boolean;
}
/**
 * Everyone in a company who may write the roster (`roster write`), with their reach: the people a notification about
 * a request goes to. Read before a company transaction is opened, like every other look at memberships.
 */
export async function plannersOf(db: Db, companyId: string): Promise<Planner[]> {
  return (await noticePeople(db, companyId)).planners;
}
/** Someone who may correct the clock (`clock correct`), with the sites their roles cover. */
export interface ClockCorrector {
  userId: string;
  reach: PlanReach;
}
/** Everyone the notifications of the food costing side go to, by what they may do. */
export interface NoticePeople {
  planners: Planner[];
  correctors: ClockCorrector[];
  /** Who sees the state of the backups (`settings write` and `hr write`: owners and admins). */
  keepers: string[];
  /** Who sets up purchase orders (`stock setup`). */
  orderers: string[];
  /** Who may say an ingredient "contains none" (`allergen confirm`): they look at an allergen re-check. */
  checkers: string[];
  /** Who may send quotes to customers (`quote send`): they hear when a customer answers one. */
  senders: string[];
  /** Who may enter the till's manager places (Training switch, Kas, Reports): whoever may change devices (`device write`). */
  tillManagers: string[];
  /** Who may write rentals (`rental write`): they hear which returns are due and which are late. */
  renters: string[];
  /** Who records temperatures (`foodsafety write`): they hear when a reading was out of its limits. */
  foodSafety: string[];
}
/**
 * The people the timed notifications go to, read in one go before a company transaction: who plans the roster, who
 * corrects the clock, who is told about backups, about orders that must go out and about allergens to look at again.
 * A corrector whose roles plan nobody (no reach at all) looks after every site.
 */
export async function noticePeople(db: Db, companyId: string): Promise<NoticePeople> {
  const { rows } = await sql<{ userId: string; role: string }>`
    select m."userId" as "userId", m.role from memberships m
    where m."organizationId" = ${companyId} order by m."userId" limit 500`.execute(db.kysely);
  const stored = await loadStoredRoles(db, companyId, [...new Set(rows.flatMap((r) => rolesOf(r.role)))]);
  const out: NoticePeople = {
    planners: [],
    correctors: [],
    keepers: [],
    orderers: [],
    checkers: [],
    senders: [],
    tillManagers: [],
    renters: [],
    foodSafety: [],
  };
  for (const r of rows) {
    const access = accessFor(r.role, stored);
    if (access.has("roster", "write"))
      out.planners.push({ userId: r.userId, reach: access.plan, publishes: access.has("roster", "publish") });
    if (access.has("clock", "correct")) out.correctors.push({ userId: r.userId, reach: access.plan });
    if (access.has("settings", "write") && access.has("hr", "write")) out.keepers.push(r.userId);
    if (access.has("stock", "setup")) out.orderers.push(r.userId);
    if (access.has("allergen", "confirm")) out.checkers.push(r.userId);
    if (access.has("quote", "send")) out.senders.push(r.userId);
    if (access.has("device", "write")) out.tillManagers.push(r.userId);
    if (access.has("rental", "write")) out.renters.push(r.userId);
    if (access.has("foodsafety", "write")) out.foodSafety.push(r.userId);
  }
  return out;
}
