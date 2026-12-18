import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";

/**
 * Managers of people (ADR 0036). A person has no manager, or one main manager who holds every authority, and may have extra
 * managers who hold only the authorities listed for them. The link only says whose people someone manages and for which
 * decisions: it never gives a switch (rights come from roles, ADR 0027).
 */
export const AUTHORITIES = ["plan", "timeoff", "swaps", "timesheets"] as const;
export type Authority = (typeof AUTHORITIES)[number];
export const MAX_EXTRA_MANAGERS = 5;
/** How far up the chain is followed when looking for a loop. */
const MAX_LEVELS = 12;

export interface ManagerLink {
  managerId: string;
  main: boolean;
  /** What this manager decides for the person; the main manager holds all of them. */
  authorities: Authority[];
}
export interface ManagerInput {
  /** The main manager, or null for none. */
  main: string | null;
  extra?: { managerId: string; authorities: unknown }[];
}

const authoritiesOf = (main: number, raw: string): Authority[] => {
  if (main) return [...AUTHORITIES];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? AUTHORITIES.filter((a) => list.includes(a)) : [];
  } catch {
    return [];
  }
};

/** The managers of one person, the main one first. */
export async function managersOf(scope: CompanyScope, staffId: string): Promise<ManagerLink[]> {
  const rows = await scope
    .selectFrom("staff_managers")
    .select(["manager_id", "main", "authorities"])
    .where("staff_id", "=", staffId)
    .orderBy("main", "desc")
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  return rows.map((r) => ({ managerId: r.manager_id, main: r.main === 1, authorities: authoritiesOf(r.main, r.authorities) }));
}

/** Everyone's managers at once, for lists and the chart: person id to links. */
export async function allManagers(scope: CompanyScope): Promise<Map<string, ManagerLink[]>> {
  const rows = await scope
    .selectFrom("staff_managers")
    .select(["staff_id", "manager_id", "main", "authorities"])
    .orderBy("main", "desc")
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  const out = new Map<string, ManagerLink[]>();
  for (const r of rows) {
    const list = out.get(r.staff_id) ?? [];
    list.push({ managerId: r.manager_id, main: r.main === 1, authorities: authoritiesOf(r.main, r.authorities) });
    out.set(r.staff_id, list);
  }
  return out;
}

/** The managers who hold one authority for a person: where a request goes first. */
export async function managersFor(scope: CompanyScope, staffId: string, authority: Authority): Promise<string[]> {
  return (await managersOf(scope, staffId)).filter((m) => m.authorities.includes(authority)).map((m) => m.managerId);
}

/** Everyone under a person, at any depth, through any manager link (their "team"). */
export async function teamOf(scope: CompanyScope, managerId: string, authority?: Authority): Promise<Set<string>> {
  const all = await allManagers(scope);
  const under = new Map<string, string[]>();
  for (const [staffId, links] of all)
    for (const l of links) {
      if (authority && !l.authorities.includes(authority)) continue;
      under.set(l.managerId, [...(under.get(l.managerId) ?? []), staffId]);
    }
  const team = new Set<string>();
  const queue = [managerId];
  while (queue.length) {
    for (const id of under.get(queue.pop()!) ?? [])
      if (id !== managerId && !team.has(id)) {
        team.add(id);
        queue.push(id);
      }
  }
  return team;
}

async function nameOf(scope: CompanyScope, id: string): Promise<string> {
  return (await scope.selectFrom("staff").select("display_name").where("id", "=", id).executeTakeFirst())?.display_name ?? "That person";
}

/** Whether `staffId` is among the managers above `start` (every manager counts, to the top). */
async function isAbove(scope: CompanyScope, staffId: string, start: string): Promise<boolean> {
  const all = await allManagers(scope);
  let level = [start];
  const seen = new Set<string>();
  for (let i = 0; i < MAX_LEVELS && level.length; i++) {
    const next: string[] = [];
    for (const id of level) {
      if (id === staffId) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const l of all.get(id) ?? []) next.push(l.managerId);
    }
    level = next;
  }
  return level.includes(staffId);
}

/** Reads and checks what was sent into the managers wanted, one per manager. */
async function wanted(
  scope: CompanyScope,
  staffId: string,
  input: ManagerInput,
): Promise<Map<string, { main: boolean; authorities: Authority[] }>> {
  const want = new Map<string, { main: boolean; authorities: Authority[] }>();
  const add = async (managerId: unknown, main: boolean, authorities: Authority[]) => {
    if (typeof managerId !== "string" || !managerId) throw new InputError("Choose who the manager is.", "managers");
    if (managerId === staffId) {
      const name = await nameOf(scope, staffId);
      throw new InputError(`${name} can't be their own manager.`, "managers", {
        key: "{{name}} can't be their own manager.",
        values: { name },
      });
    }
    if (want.has(managerId)) {
      const name = await nameOf(scope, managerId);
      throw new InputError(`${name} is in the list twice.`, "managers", { key: "{{name}} is in the list twice.", values: { name } });
    }
    const person = await scope.selectFrom("staff").select(["id", "archived_at"]).where("id", "=", managerId).executeTakeFirst();
    if (!person || person.archived_at != null)
      throw new InputError("One of the managers isn't in the list any more. Choose again.", "managers");
    if (await isAbove(scope, staffId, managerId)) {
      const [manager, person] = [await nameOf(scope, managerId), await nameOf(scope, staffId)];
      throw new InputError(`${manager} already reports to ${person}, so ${person} can't report to ${manager}.`, "managers", {
        key: "{{manager}} already reports to {{person}}, so {{person}} can't report to {{manager}}.",
        values: { manager, person },
      });
    }
    want.set(managerId, { main, authorities });
  };
  if (input.main != null) await add(input.main, true, [...AUTHORITIES]);
  const extra = input.extra ?? [];
  if (!Array.isArray(extra)) throw new InputError("Send the extra managers as a list.", "managers");
  if (extra.length > MAX_EXTRA_MANAGERS)
    throw new InputError(`A person can have at most ${MAX_EXTRA_MANAGERS} extra managers.`, "managers", {
      key: "A person can have at most {{count}} extra managers.",
      values: { count: MAX_EXTRA_MANAGERS },
    });
  if (extra.length && input.main == null) throw new InputError("Choose a main manager before adding extra ones.", "managers");
  for (const e of extra) {
    const list = e && typeof e === "object" ? (e as { authorities?: unknown }).authorities : null;
    if (!Array.isArray(list) || list.length === 0 || !list.every((a) => (AUTHORITIES as readonly unknown[]).includes(a)))
      throw new InputError("Choose what each extra manager decides: shifts, time off, swaps or timesheets.", "authorities");
    await add(
      e?.managerId,
      false,
      AUTHORITIES.filter((a) => list.includes(a)),
    );
  }
  return want;
}

/**
 * Sets all the managers of one person in one save. Only rows that changed are written (ADR 0005). Refused when someone would
 * end up above themselves.
 */
export async function setManagers(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  input: ManagerInput,
  now = Date.now(),
): Promise<void> {
  const person = await scope.selectFrom("staff").select(["id", "display_name"]).where("id", "=", staffId).executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more.", "id");
  const want = await wanted(scope, staffId, input);
  const have = await scope
    .selectFrom("staff_managers")
    .select(["id", "manager_id", "main", "authorities"])
    .where("staff_id", "=", staffId)
    .execute();
  const label = `Managers of ${person.display_name}`;
  const stay = new Set<string>();
  for (const row of have) {
    const w = want.get(row.manager_id);
    if (!w) {
      await deleteRow(scope, ctx, "staff_managers", row.id, label);
      continue;
    }
    stay.add(row.manager_id);
    const text = JSON.stringify(w.main ? [] : w.authorities);
    if (row.main !== (w.main ? 1 : 0) || row.authorities !== text)
      await updateRow(scope, ctx, "staff_managers", row.id, { main: w.main ? 1 : 0, authorities: text }, label);
  }
  for (const [managerId, w] of want)
    if (!stay.has(managerId))
      await createRow(
        scope,
        ctx,
        "staff_managers",
        {
          id: crypto.randomUUID(),
          staff_id: staffId,
          manager_id: managerId,
          main: w.main ? 1 : 0,
          authorities: JSON.stringify(w.main ? [] : w.authorities),
          created_at: now,
        },
        label,
      );
}

/**
 * Called when a person is archived: those who reported to them report to the archived person's own main manager instead (or to
 * nobody), and extra manager rows of theirs end. Returns how many people moved.
 */
export async function passReportsUp(scope: CompanyScope, ctx: ChangeContext, archivedId: string): Promise<number> {
  const rows = await scope.selectFrom("staff_managers").select(["id", "staff_id", "main"]).where("manager_id", "=", archivedId).execute();
  if (!rows.length) return 0;
  const above = (await managersOf(scope, archivedId)).find((m) => m.main);
  const name = await nameOf(scope, archivedId);
  let moved = 0;
  for (const row of rows) {
    const label = `Managers of ${await nameOf(scope, row.staff_id)}`;
    const target = row.main === 1 && above && above.managerId !== row.staff_id ? above.managerId : null;
    const there = target
      ? await scope
          .selectFrom("staff_managers")
          .select("id")
          .where("staff_id", "=", row.staff_id)
          .where("manager_id", "=", target)
          .executeTakeFirst()
      : null;
    if (target && !there) await updateRow(scope, ctx, "staff_managers", row.id, { manager_id: target }, `${label} (${name} left)`);
    else {
      await deleteRow(scope, ctx, "staff_managers", row.id, `${label} (${name} left)`);
      if (target && there) await updateRow(scope, ctx, "staff_managers", there.id, { main: 1, authorities: "[]" }, label);
    }
    if (row.main === 1) moved++;
  }
  return moved;
}

export interface TeamView {
  /** Who this person reports to: the main manager first, with what each decides. */
  managers: { id: string; name: string; main: boolean; authorities: Authority[] }[];
  /** Everyone under them, at any depth, by name. */
  team: { id: string; name: string }[];
}

/** A person's own managers and team, by name, for their My shifts page (people who left are left out). */
export async function myTeam(scope: CompanyScope, staffId: string): Promise<TeamView> {
  const people = new Map(
    (await scope.selectFrom("staff").select(["id", "display_name", "archived_at"]).execute())
      .filter((p) => p.archived_at == null)
      .map((p) => [p.id, p.display_name]),
  );
  const managers = (await managersOf(scope, staffId))
    .filter((m) => people.has(m.managerId))
    .map((m) => ({ id: m.managerId, name: people.get(m.managerId)!, main: m.main, authorities: m.authorities }));
  const team = [...(await teamOf(scope, staffId))]
    .filter((id) => people.has(id))
    .map((id) => ({ id, name: people.get(id)! }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { managers, team };
}
