import { ConflictError, createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { cleanName, sameName } from "./text.ts";

/**
 * Positions: what a shift needs and a person can do. Each business keeps its own list. A position that
 * people, shifts or staffing needs name is archived, not deleted, so they keep it if it comes back; one that
 * nothing names can be deleted (`removePositions`).
 */
export interface PositionView {
  id: string;
  name: string;
  archived: boolean;
  /** People (not archived) who can do it. */
  people: number;
}

/** Offered to a business that has no positions yet. */
export const USUAL_POSITIONS = ["Cook", "Bartender", "Server", "Runner", "Busser"];

const rows = (scope: CompanyScope) => scope.selectFrom("positions").select(["id", "name", "archived_at", "created_at"]).execute();

export async function listPositions(scope: CompanyScope, opts: { archived?: boolean } = {}): Promise<PositionView[]> {
  const active = new Set((await scope.selectFrom("staff").select("id").where("archived_at", "is", null).execute()).map((s) => s.id));
  const count = new Map<string, Set<string>>();
  for (const l of await scope.selectFrom("staff_positions").select(["staff_id", "position_id"]).execute())
    if (active.has(l.staff_id)) count.set(l.position_id, (count.get(l.position_id) ?? new Set()).add(l.staff_id));
  return (await rows(scope))
    .filter((r) => opts.archived || r.archived_at == null)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((r) => ({ id: r.id, name: r.name, archived: r.archived_at != null, people: count.get(r.id)?.size ?? 0 }));
}

const one = async (scope: CompanyScope, id: string) => (await listPositions(scope, { archived: true })).find((p) => p.id === id)!;

/** Adds a position; one with the same name that was archived comes back instead of a second one. */
export async function addPosition(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { name?: unknown },
  now = Date.now(),
): Promise<PositionView> {
  const name = cleanName(input.name);
  const same = (await rows(scope)).filter((r) => sameName(r.name, name));
  if (same.some((r) => r.archived_at == null)) throw new ConflictError(`There is already a position called ${name}.`, "name");
  const back = same[0];
  if (back) {
    await updateRow(scope, ctx, "positions", back.id, { archived_at: null, name }, `Position ${name}`);
    return one(scope, back.id);
  }
  const id = crypto.randomUUID();
  await createRow(scope, ctx, "positions", { id, name, archived_at: null, created_at: now }, `Position ${name}`);
  return one(scope, id);
}

/** The usual five, for a business that has none: the ones it has already (archived or not) are left as they are. */
export async function addUsualPositions(scope: CompanyScope, ctx: ChangeContext, now = Date.now()): Promise<PositionView[]> {
  const have = await rows(scope);
  for (const [i, name] of USUAL_POSITIONS.entries()) {
    if (have.some((r) => sameName(r.name, name))) continue;
    // One millisecond apart, so they are listed in this order wherever the order of adding counts.
    await createRow(scope, ctx, "positions", { id: crypto.randomUUID(), name, archived_at: null, created_at: now + i }, `Position ${name}`);
  }
  return listPositions(scope);
}

export async function updatePosition(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { name?: unknown; archived?: unknown },
  now = Date.now(),
): Promise<PositionView> {
  const all = await rows(scope);
  const position = all.find((r) => r.id === id);
  if (!position) throw new InputError("That position doesn't exist any more.", "id");
  const patch: { name?: string; archived_at?: number | null } = {};
  if (input.name != null) patch.name = cleanName(input.name);
  if (input.archived != null) {
    if (typeof input.archived !== "boolean") throw new InputError("Choose archived or not.", "archived");
    if (input.archived !== (position.archived_at != null)) patch.archived_at = input.archived ? now : null;
  }
  const name = patch.name ?? position.name;
  const active = patch.archived_at === undefined ? position.archived_at == null : patch.archived_at === null;
  if (active && all.some((r) => r.id !== id && r.archived_at == null && sameName(r.name, name)))
    throw new ConflictError(`There is already a position called ${name}.`, "name");
  await updateRow(scope, ctx, "positions", id, patch, `Position ${name}`);
  return one(scope, id);
}

/** The most positions deleted in one go. */
export const MAX_REMOVED = 200;
/**
 * Deletes the positions chosen. One that a person has, a shift is for or a site's staffing needs name is
 * archived instead: deleting it would take it off them for good, and an undo would not bring that back.
 * Returns the names of both kinds.
 */
export async function removePositions(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { ids?: unknown },
  now = Date.now(),
): Promise<{ deleted: string[]; archived: string[] }> {
  if (!Array.isArray(input.ids) || input.ids.length === 0 || input.ids.some((id) => typeof id !== "string"))
    throw new InputError("Choose the positions to delete.", "ids");
  if (input.ids.length > MAX_REMOVED) throw new InputError(`Choose at most ${MAX_REMOVED} positions at a time.`, "ids");
  const ids = [...new Set(input.ids as string[])];
  const chosen = (await rows(scope)).filter((r) => ids.includes(r.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (chosen.length === 0) throw new InputError("Those positions aren't in the list any more.", "ids");
  const used = new Set<string>();
  for (const table of ["staff_positions", "shifts", "staffing_needs"] as const)
    for (const r of await scope.selectFrom(table).select("position_id").where("position_id", "in", ids).execute())
      if (r.position_id) used.add(r.position_id);
  // What staff were told is kept on the shift as it was, position included.
  for (const r of await scope.selectFrom("shifts").select("told").where("told", "is not", null).execute())
    for (const id of ids) if (r.told?.includes(`"${id}"`)) used.add(id);
  const done = { deleted: [] as string[], archived: [] as string[] };
  for (const p of chosen) {
    if (!used.has(p.id)) {
      await deleteRow(scope, ctx, "positions", p.id, `Position ${p.name}`);
      done.deleted.push(p.name);
    } else {
      if (p.archived_at == null) await updateRow(scope, ctx, "positions", p.id, { archived_at: now }, `Position ${p.name}`);
      done.archived.push(p.name);
    }
  }
  return done;
}
