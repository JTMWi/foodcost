import { withCompany, type Db } from "@foodcost/db";
import { roles, statements, taskLevel, TASK_LEVELS, type RoleName, type TaskLevel } from "./roles.ts";

/**
 * What a person may do (ADR 0027). A person holds one or more roles, written in memberships as one text with commas.
 * What a role allows is a list of switches, "area.action". A role the business has saved (`company_roles`) uses its own
 * switches; a role with no row is the ready-made one in code (`roles.ts`), so an update changes nobody's access.
 * A switch is on when any of a person's roles has it on; there is no "off" that beats an "on", so roles never conflict.
 */

/** The sign-in library's own areas: people, invitations and the business itself. `can()` and `Access` answer for ours only. */
const LIBRARY_AREAS = new Set(["organization", "member", "invitation", "team", "ac"]);

/** Every switch there is, as "area.action", in the order the screens list them. */
export const SWITCHES: readonly string[] = Object.entries(statements)
  .filter(([area]) => !LIBRARY_AREAS.has(area))
  .flatMap(([area, actions]) => actions.map((action) => `${area}.${action}`));

const SWITCH_SET = new Set(SWITCHES);
export const isSwitch = (x: unknown): x is string => typeof x === "string" && SWITCH_SET.has(x);

/** The roles of a membership text: "cook,chef" is two. Empty parts are dropped. */
export function rolesOf(text: string): string[] {
  return [
    ...new Set(
      String(text ?? "")
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean),
    ),
  ];
}

const isBuiltIn = (key: string): key is RoleName => Object.hasOwn(roles, key);

/**
 * Roles whose switches are fixed: always the ready-made ones in `roles.ts`. A `company_roles` row with one of these keys
 * (only a restored backup or an undo could bring one) is never read, so nobody takes rights from every owner, or gives
 * every admin more, by writing such a row.
 */
export const LOCKED_ROLES: readonly string[] = ["owner", "admin"];

/** The switches of a ready-made role, read from its definition in `roles.ts` (one definition, never copied). */
export function bundleSwitches(name: RoleName): string[] {
  const own = roles[name].statements as Record<string, readonly string[]>;
  return SWITCHES.filter((s) => {
    const [area, action] = s.split(".") as [string, string];
    return own[area]?.includes(action) ?? false;
  });
}

/** A role a business saved: what `company_roles` holds, read. */
export interface StoredRole {
  key: string;
  /** The name the business gave it. */
  name: string;
  switches: string[];
  taskLevel: TaskLevel;
  /** Whom the role may plan shifts for (ADR 0027); absent: as before phase 3, everyone. */
  plan?: PlanReach;
}

/**
 * Whom a person may plan shifts for. `all`: everyone. Otherwise a person is in reach when every one of their positions is
 * in `positions`, and a shift when its site is in `sites` (empty: every site). A person with no position is never in reach
 * of a planner who does not plan everyone.
 */
export interface PlanReach {
  all: boolean;
  positions: string[];
  sites: string[];
  /** Also the people who report to the holder (ADR 0036): the manager links that carry the `plan` authority. Absent: no. */
  team?: boolean;
}

/** Owner, admin and manager plan everyone; every other ready-made role plans nobody until a business says whom. */
export const builtInPlan = (key: string): PlanReach => ({ all: ["owner", "admin", "manager"].includes(key), positions: [], sites: [] });

export interface Access {
  /** The person's roles by key. */
  roles: string[];
  /** Every switch that is on, "area.action". */
  switches: ReadonlySet<string>;
  /** The highest level among their roles; "staff" when none is known. */
  taskLevel: TaskLevel;
  /** True when one of their roles is Owner. */
  isOwner: boolean;
  /** Whom they may plan shifts for: what their roles add up to. */
  plan: PlanReach;
  has(area: string, action: string): boolean;
}

const levelIndex = (l: TaskLevel) => TASK_LEVELS.indexOf(l);

/** What a membership text allows, given the roles the business saved (none: only the ready-made ones). */
export function accessFor(roleText: string, stored: ReadonlyMap<string, StoredRole> = new Map()): Access {
  const keys = rolesOf(roleText);
  const switches = new Set<string>();
  let level: TaskLevel = "staff";
  const plan: PlanReach = { all: false, positions: [], sites: [], team: false };
  let everySite = false;
  for (const key of keys) {
    const own = LOCKED_ROLES.includes(key) ? undefined : stored.get(key);
    let mine: readonly string[];
    let mineLevel: TaskLevel;
    if (own) {
      mine = own.switches;
      mineLevel = own.taskLevel;
    } else if (isBuiltIn(key)) {
      mine = bundleSwitches(key);
      mineLevel = taskLevel(key);
    } else continue; // a name nobody knows allows nothing
    const reach = own ? (own.plan ?? { all: true, positions: [], sites: [] }) : builtInPlan(key);
    if (reach.all || reach.positions.length || reach.team) {
      plan.all ||= reach.all;
      plan.team ||= reach.team === true;
      plan.positions.push(...reach.positions);
      if (reach.sites.length === 0) everySite = true;
      else plan.sites.push(...reach.sites);
    }
    for (const s of mine) if (isSwitch(s)) switches.add(s);
    if (levelIndex(mineLevel) > levelIndex(level)) level = mineLevel;
  }
  return {
    roles: keys,
    switches,
    taskLevel: level,
    isOwner: keys.includes("owner"),
    plan: {
      all: plan.all,
      positions: [...new Set(plan.positions)],
      sites: everySite ? [] : [...new Set(plan.sites)],
      team: plan.team === true,
    },
    has: (area, action) => switches.has(`${area}.${action}`),
  };
}

function levelOf(x: unknown): TaskLevel {
  return (TASK_LEVELS as readonly unknown[]).includes(x) ? (x as TaskLevel) : "staff";
}

/** A JSON list of ids (positions, sites); anything else is an empty list. */
export function idsOf(json: string | null): string[] {
  try {
    const x: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function switchesOf(json: string): string[] {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) ? list.filter(isSwitch) : [];
  } catch {
    return [];
  }
}

/** The saved roles among `keys` in one business (archived ones allow nothing and are left out). */
export async function loadStoredRoles(db: Db, companyId: string, keys: string[]): Promise<Map<string, StoredRole>> {
  if (keys.length === 0) return new Map();
  const rows = await withCompany(db, companyId, (s) =>
    s
      .selectFrom("company_roles")
      .select(["key", "name", "switches", "task_level", "plans_all", "plans_team", "plan_positions", "plan_sites"])
      .where("key", "in", keys)
      .where("archived_at", "is", null)
      .execute(),
  );
  return new Map(
    rows
      .filter((r) => !LOCKED_ROLES.includes(r.key))
      .map((r) => [
        r.key,
        {
          key: r.key,
          name: r.name,
          switches: switchesOf(r.switches),
          taskLevel: levelOf(r.task_level),
          plan: { all: r.plans_all === 1, positions: idsOf(r.plan_positions), sites: idsOf(r.plan_sites), team: r.plans_team === 1 },
        },
      ]),
  );
}

/** What a person with this membership text may do in this business, now. */
export async function loadAccess(db: Db, companyId: string, roleText: string): Promise<Access> {
  const keys = rolesOf(roleText);
  return accessFor(roleText, await loadStoredRoles(db, companyId, keys));
}
