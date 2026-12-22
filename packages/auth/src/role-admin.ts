import { sql } from "kysely";
import { createRow, deleteRow, InputError, updateRow, withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import {
  accessFor,
  builtInPlan,
  bundleSwitches,
  idsOf,
  isSwitch,
  loadStoredRoles,
  LOCKED_ROLES,
  rolesOf,
  SWITCHES,
  type Access,
  type PlanReach,
  type StoredRole,
} from "./access.ts";
import { changedFrom, presetOf, WHOLE_PRESETS } from "./presets.ts";
import { ROLE_NAMES, TASK_LEVELS, taskLevel, type RoleName, type TaskLevel } from "./roles.ts";

/**
 * Making, changing and giving roles (ADR 0027). The rules live here, one place, so the routes only ask who is allowed:
 * - Owner and Admin can't be changed (nobody locks the business out by editing them); a copy of them is a new role.
 * - A role is given or saved only with switches its giver has on too, and no higher task level than their own.
 * - Another built-in role may be edited; "reset" deletes the row and the ready-made one is back.
 * - A role nobody holds can be deleted; one that someone holds can't.
 * - At least one person always holds Owner.
 */

export { LOCKED_ROLES };
const isBuiltIn = (key: string): key is RoleName => (ROLE_NAMES as readonly string[]).includes(key);
/** The built-in roles in the order the screens list them. */
const SHOWN_ORDER: readonly RoleName[] = [
  "owner",
  "admin",
  "manager",
  "chef",
  "cook",
  "kitchen_help",
  "front_of_house",
  "rental_staff",
  "viewer",
];
export const isCustomKey = (key: string) => /^r_[A-Za-z0-9]{6,40}$/.test(key);

/** The names a new role can't take, because they are what built-in roles are called on screen. */
const TAKEN_NAMES = ["owner", "admin", "manager", "chef", "cook", "staff", "kitchen help", "rental staff", "viewer"];

export interface RoleView {
  key: string;
  /** Null for a built-in role: the screen has its name in its own words. */
  name: string | null;
  builtIn: boolean;
  /** Owner and Admin: shown, never changed. */
  locked: boolean;
  /** True when the business has changed or made this role (a built-in role with no row is the ready-made one). */
  saved: boolean;
  switches: string[];
  taskLevel: TaskLevel;
  /** The whole-role preset it started from, and what that set then; `changed` is what differs now. */
  preset: string | null;
  presetSwitches: string[] | null;
  changed: { on: string[]; off: string[] } | null;
  /** People who hold it now, and invitations that name it. */
  /** Whom the role may plan shifts for (only meaningful with `roster.write`). */
  plan: PlanReach;
  holders: number;
  invited: number;
}

type Row = {
  key: string;
  name: string;
  switches: string;
  preset: string | null;
  preset_snapshot: string | null;
  task_level: string;
  archived_at: number | null;
  plans_all: number;
  plans_team: number;
  plan_positions: string;
  plan_sites: string;
};

const list = (json: string | null): string[] => {
  try {
    const x: unknown = JSON.parse(json ?? "[]");
    return Array.isArray(x) ? x.filter(isSwitch) : [];
  } catch {
    return [];
  }
};

function view(key: string, row: Row | undefined, holders: number, invited: number): RoleView {
  const builtIn = isBuiltIn(key);
  const ready = builtIn ? bundleSwitches(key) : [];
  const switches = row ? list(row.switches) : ready;
  const preset = builtIn ? key : (row?.preset ?? null);
  const presetSwitches = builtIn ? ready : row?.preset_snapshot != null ? list(row.preset_snapshot) : null;
  const changed = presetSwitches ? changedFrom(presetSwitches, switches) : null;
  return {
    key,
    name: builtIn ? null : (row?.name ?? key),
    builtIn,
    locked: LOCKED_ROLES.includes(key),
    saved: !!row,
    switches,
    taskLevel: row
      ? (TASK_LEVELS as readonly string[]).includes(row.task_level)
        ? (row.task_level as TaskLevel)
        : "staff"
      : taskLevel(key),
    preset,
    presetSwitches,
    changed: changed && (changed.on.length || changed.off.length) ? changed : null,
    plan: row
      ? { all: row.plans_all === 1, positions: idsOf(row.plan_positions), sites: idsOf(row.plan_sites), team: row.plans_team === 1 }
      : builtInPlan(key),
    holders,
    invited,
  };
}

/** How many people and open invitations hold each role key in this business. */
async function counts(db: Db, companyId: string): Promise<{ people: Map<string, number>; invited: Map<string, number> }> {
  const tally = (rows: { role: string }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) for (const k of rolesOf(r.role)) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const people = await sql<{ role: string }>`select role from memberships where "organizationId" = ${companyId}`.execute(db.kysely);
  const invited = await sql<{ role: string }>`
    select role from invitations where "organizationId" = ${companyId} and status = 'pending'`.execute(db.kysely);
  return { people: tally(people.rows), invited: tally(invited.rows) };
}

async function savedRows(db: Db, companyId: string): Promise<Row[]> {
  return withCompany(db, companyId, (s) =>
    s
      .selectFrom("company_roles")
      .select([
        "key",
        "name",
        "switches",
        "preset",
        "preset_snapshot",
        "task_level",
        "archived_at",
        "plans_all",
        "plans_team",
        "plan_positions",
        "plan_sites",
      ])
      .where("archived_at", "is", null)
      .orderBy("created_at")
      .orderBy("id")
      .execute(),
  );
}

/** Every role of the business: the seven built-in ones (as changed, if they were) and the ones it made. */
export async function listRoles(db: Db, companyId: string): Promise<RoleView[]> {
  const rows = await savedRows(db, companyId);
  const { people, invited } = await counts(db, companyId);
  // A row for Owner or Admin is never read (see LOCKED_ROLES): the list shows the ready-made role, as access uses it.
  const byKey = new Map(rows.filter((r) => !LOCKED_ROLES.includes(r.key)).map((r) => [r.key, r]));
  const keys = [...SHOWN_ORDER, ...rows.map((r) => r.key).filter((k) => !isBuiltIn(k))];
  return keys.map((k) => view(k, byKey.get(k), people.get(k) ?? 0, invited.get(k) ?? 0));
}

export interface RoleInput {
  /** Absent: a new role. A built-in key: change that role. */
  key?: unknown;
  name?: unknown;
  switches?: unknown;
  preset?: unknown;
  taskLevel?: unknown;
  /** Whom the role may plan shifts for: `{ all, positions, sites }`. Absent: unchanged (a new role plans nobody). */
  plan?: unknown;
}

function cleanSwitches(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new InputError("Choose the rights this role has.", "switches");
  const bad = raw.filter((s) => !isSwitch(s));
  if (bad.length) throw new InputError("One of the rights isn't one this app knows. Reload the page and try again.", "switches");
  return SWITCHES.filter((s) => raw.includes(s));
}

/** Reads the plan a request names; a part left out is empty. Ids are kept as sent: one that matches nothing does no harm. */
function cleanPlan(raw: unknown): PlanReach {
  const x = (raw ?? {}) as { all?: unknown; positions?: unknown; sites?: unknown; team?: unknown };
  const ids = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((i): i is string => typeof i === "string" && i.length > 0 && i.length < 80))] : [];
  return { all: x.all === true, positions: ids(x.positions), sites: ids(x.sites), team: x.team === true };
}

/** A plan beyond the giver's own reach (they can only hand out what they can do). */
function planBeyond(actor: Access, plan: PlanReach): void {
  if (actor.plan.all) return;
  const extraSites =
    plan.sites.length === 0
      ? actor.plan.sites.length > 0
      : plan.sites.some((s) => actor.plan.sites.length > 0 && !actor.plan.sites.includes(s));
  if (plan.all || (plan.team && !actor.plan.team) || plan.positions.some((p) => !actor.plan.positions.includes(p)) || extraSites)
    throw new InputError("You can't let a role plan for people you can't plan for yourself.", "plan");
}

/** A role the actor may not hand out: what they would give is more than what they have. */
function beyond(actor: Access, switches: readonly string[], level: TaskLevel): void {
  const more = switches.filter((s) => !actor.switches.has(s));
  if (more.length)
    throw new InputError(`You can't give a role rights you don't have yourself (${more.length} of them). Ask an owner.`, "switches", {
      key: "You can't give a role rights you don't have yourself ({{length}} of them). Ask an owner.",
      values: { length: more.length },
    });
  if (TASK_LEVELS.indexOf(level) > TASK_LEVELS.indexOf(actor.taskLevel))
    throw new InputError("You can't give a role a higher level for tasks than your own.", "taskLevel");
}

/** Makes a role, or saves changes to one. Returns its key. The caller asks for the password where rights are big. */
export async function saveRole(
  scope: CompanyScope,
  ctx: ChangeContext,
  actor: Access,
  input: RoleInput,
  now = Date.now(),
): Promise<string> {
  const given = input.key == null || input.key === "" ? null : String(input.key);
  if (given && LOCKED_ROLES.includes(given))
    throw new InputError("The Owner and Admin roles can't be changed. Copy one to make a role of your own.", "key");
  if (given && !isBuiltIn(given) && !isCustomKey(given))
    throw new InputError("That role isn't known. Reload the page and try again.", "key");
  const switches = cleanSwitches(input.switches);
  const level = (TASK_LEVELS as readonly unknown[]).includes(input.taskLevel) ? (input.taskLevel as TaskLevel) : null;
  if (!level) throw new InputError("Choose the level this role has for tasks.", "taskLevel");
  beyond(actor, switches, level);
  const asked = input.plan === undefined ? null : cleanPlan(input.plan);
  if (asked) planBeyond(actor, asked);

  const row = given
    ? await scope.selectFrom("company_roles").selectAll().where("key", "=", given).where("archived_at", "is", null).executeTakeFirst()
    : undefined;
  if (given && !isBuiltIn(given) && !row) throw new InputError("That role isn't there any more. Reload the page.", "key");

  let name: string;
  let preset: string | null;
  let snapshot: string | null;
  if (given && isBuiltIn(given)) {
    // A built-in role keeps its name and is always "started from" its own ready-made version.
    name = given;
    preset = given;
    snapshot = JSON.stringify(bundleSwitches(given));
  } else {
    name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
    if (!name) throw new InputError("Give the role a name.", "name");
    if (name.length > 40) throw new InputError("Keep the name to 40 characters.", "name");
    if (TAKEN_NAMES.includes(name.toLowerCase())) throw new InputError("That name is used by a ready-made role. Choose another.", "name");
    const clash = await scope.selectFrom("company_roles").select(["key", "name"]).where("archived_at", "is", null).execute();
    if (clash.some((r) => r.key !== given && r.name.toLowerCase() === name.toLowerCase()))
      throw new InputError("Another role already has that name.", "name");
    const from = input.preset == null || input.preset === "" ? null : String(input.preset);
    const found = from ? presetOf(from) : undefined;
    if (from && !(found?.whole && (WHOLE_PRESETS as readonly string[]).includes(from)))
      throw new InputError("That ready-made role isn't known.", "preset");
    preset = from;
    // What the preset set is taken when the role starts from it or is pointed at another one; otherwise it is kept.
    snapshot = !from
      ? null
      : row && row.preset === from && row.preset_snapshot
        ? row.preset_snapshot
        : JSON.stringify(bundleSwitches(from as RoleName));
  }

  // A plan not sent is kept; a saved role with none keeps what it had, a built-in one starts from its ready-made reach.
  const plan: PlanReach =
    asked ??
    (row
      ? { all: row.plans_all === 1, positions: idsOf(row.plan_positions), sites: idsOf(row.plan_sites), team: row.plans_team === 1 }
      : given && isBuiltIn(given)
        ? builtInPlan(given)
        : { all: false, positions: [], sites: [] });
  const planColumns = {
    plans_all: plan.all ? 1 : 0,
    plans_team: plan.team ? 1 : 0,
    plan_positions: JSON.stringify(plan.positions),
    plan_sites: JSON.stringify(plan.sites),
  };
  if (row) {
    await updateRow(
      scope,
      ctx,
      "company_roles",
      row.id,
      { name, switches: JSON.stringify(switches), preset, preset_snapshot: snapshot, task_level: level, ...planColumns },
      `Role ${name}`,
    );
    return row.key;
  }
  const key = given ?? `r_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await createRow(
    scope,
    ctx,
    "company_roles",
    {
      id: crypto.randomUUID(),
      key,
      name,
      switches: JSON.stringify(switches),
      preset,
      preset_snapshot: snapshot,
      task_level: level,
      ...planColumns,
      created_at: now,
      archived_at: null,
    },
    `Role ${name}`,
  );
  return key;
}

/**
 * How many people and invitations hold a role. Read before the company transaction opens (SQLite has one connection) and
 * handed to `removeRole`.
 */
export async function holdersOf(db: Db, companyId: string, key: string): Promise<number> {
  const { people, invited } = await counts(db, companyId);
  return (people.get(key) ?? 0) + (invited.get(key) ?? 0);
}

/** Deletes a role the business made, or puts a built-in one back to the ready-made version ("reset"). */
export async function removeRole(scope: CompanyScope, ctx: ChangeContext, key: string, held: number): Promise<{ reset: boolean }> {
  if (LOCKED_ROLES.includes(key)) throw new InputError("The Owner and Admin roles can't be removed.", "key");
  const row = await scope
    .selectFrom("company_roles")
    .select(["id", "name"])
    .where("key", "=", key)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!row) throw new InputError("That role isn't there any more. Reload the page.", "key");
  if (!isBuiltIn(key) && held > 0)
    throw new InputError(
      held === 1
        ? "One person or invitation has this role. Give them another role first."
        : `${held} people and invitations have this role. Give them another role first.`,
      "key",
      held === 1
        ? { key: "One person or invitation has this role. Give them another role first." }
        : { key: "{{held}} people and invitations have this role. Give them another role first.", values: { held } },
    );
  await deleteRow(scope, ctx, "company_roles", row.id, `Role ${row.name}`);
  return { reset: isBuiltIn(key) };
}

export interface GiveCheck {
  /** Roles in the order given, no repeats. */
  keys: string[];
  /** True when one of them is Owner, or has a switch that makes people or roles: the password is asked again. */
  big: boolean;
}

/**
 * Checks a set of roles a person is about to be given: each exists in this business, the giver has every switch of each
 * (and the Owner role only if they are an owner), and there is at least one.
 */
export async function checkGive(db: Db, companyId: string, actor: Access, raw: unknown): Promise<GiveCheck> {
  const keys = Array.isArray(raw) ? [...new Set(raw.map((k) => String(k)))] : typeof raw === "string" ? rolesOf(raw) : [];
  if (keys.length === 0) throw new InputError("Choose at least one role.", "roles");
  const stored = await loadStoredRoles(db, companyId, keys);
  let big = false;
  for (const key of keys) {
    const known = stored.has(key) || isBuiltIn(key);
    if (!known) throw new InputError("One of those roles isn't there any more. Reload the page.", "roles");
    if (key === "owner" && !actor.isOwner) throw new InputError("Only an owner can make someone an owner.", "roles");
    const theirs = accessFor(key, stored);
    const more = [...theirs.switches].filter((s) => !actor.switches.has(s));
    if (more.length) throw new InputError("You can't give a role that has rights you don't have yourself. Ask an owner.", "roles");
    if (key === "owner" || [...theirs.switches].some((s) => s.startsWith("hr.") || s.startsWith("roles."))) big = true;
  }
  return { keys, big };
}

/** Writes a person's roles (our own write: the sign-in library refuses names it doesn't know). Keeps one owner at least. */
export async function setMemberRoles(db: Db, companyId: string, memberId: string, keys: readonly string[]): Promise<void> {
  const { rows } = await sql<{ id: string; role: string }>`
    select id, role from memberships where "organizationId" = ${companyId}`.execute(db.kysely);
  const me = rows.find((r) => r.id === memberId);
  if (!me) throw new InputError("That person isn't in this business.", "roles");
  const owners = rows.filter((r) => rolesOf(r.role).includes("owner"));
  if (rolesOf(me.role).includes("owner") && !keys.includes("owner") && owners.every((o) => o.id === memberId))
    throw new InputError("A business always has at least one owner. Make someone else an owner first.", "roles");
  await sql`update memberships set role = ${keys.join(",")} where id = ${memberId} and "organizationId" = ${companyId}`.execute(db.kysely);
}

/** Writes the roles an invitation carries (the library made it with a role it knows). */
export async function setInvitationRoles(db: Db, companyId: string, invitationId: string, keys: readonly string[]): Promise<void> {
  await sql`update invitations set role = ${keys.join(",")} where id = ${invitationId} and "organizationId" = ${companyId}`.execute(
    db.kysely,
  );
}

export type { StoredRole };
