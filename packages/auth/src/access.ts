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
}

export interface Access {
  /** The person's roles by key. */
  roles: string[];
  /** Every switch that is on, "area.action". */
  switches: ReadonlySet<string>;
  /** The highest level among their roles; "staff" when none is known. */
  taskLevel: TaskLevel;
  /** True when one of their roles is Owner. */
  isOwner: boolean;
  has(area: string, action: string): boolean;
}

const levelIndex = (l: TaskLevel) => TASK_LEVELS.indexOf(l);

/** What a membership text allows, given the roles the business saved (none: only the ready-made ones). */
export function accessFor(roleText: string, stored: ReadonlyMap<string, StoredRole> = new Map()): Access {
  const keys = rolesOf(roleText);
  const switches = new Set<string>();
  let level: TaskLevel = "staff";
  for (const key of keys) {
    const own = stored.get(key);
    let mine: readonly string[];
    let mineLevel: TaskLevel;
    if (own) {
      mine = own.switches;
      mineLevel = own.taskLevel;
    } else if (isBuiltIn(key)) {
      mine = bundleSwitches(key);
      mineLevel = taskLevel(key);
    } else continue; // a name nobody knows allows nothing
    for (const s of mine) if (isSwitch(s)) switches.add(s);
    if (levelIndex(mineLevel) > levelIndex(level)) level = mineLevel;
  }
  return {
    roles: keys,
    switches,
    taskLevel: level,
    isOwner: keys.includes("owner"),
    has: (area, action) => switches.has(`${area}.${action}`),
  };
}

function levelOf(x: unknown): TaskLevel {
  return (TASK_LEVELS as readonly unknown[]).includes(x) ? (x as TaskLevel) : "staff";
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
      .select(["key", "name", "switches", "task_level"])
      .where("key", "in", keys)
      .where("archived_at", "is", null)
      .execute(),
  );
  return new Map(
    rows.map((r) => [r.key, { key: r.key, name: r.name, switches: switchesOf(r.switches), taskLevel: levelOf(r.task_level) }]),
  );
}

/** What a person with this membership text may do in this business, now. */
export async function loadAccess(db: Db, companyId: string, roleText: string): Promise<Access> {
  const keys = rolesOf(roleText);
  return accessFor(roleText, await loadStoredRoles(db, companyId, keys));
}
