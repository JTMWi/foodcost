import type { Selectable } from "kysely";
import type { CompanyScope } from "./scope.ts";
import type { CompanyTable, Database } from "./schema.ts";

/**
 * Writes that are recorded in the change history and can be undone.
 * Feature code that edits company data should use these instead of the
 * raw scope helpers, so every edit shows up on the History screen.
 */
export type HistoryTable = Exclude<
  { [K in CompanyTable]: Database[K] extends { id: string } ? K : never }[CompanyTable],
  "events" | "changes" | "dimona_declarations" | "staff_files" | "task_media" | "supplier_papers"
>;

export interface ChangeContext {
  userId: string | null;
  source: "app" | "import" | "device" | "system";
  /** One id per request; changes in a batch are shown together. */
  batchId: string;
  now?: number;
}

/** Undo was refused for a reason the person can understand; the message is meant to be shown. */
export class UndoRefusedError extends Error {}

export class HistoryConflictError extends UndoRefusedError {
  constructor(label: string) {
    super(`"${label}" was changed again after this edit, so undoing it would overwrite newer work. Undo the newer change first.`);
  }
}

type Row = Record<string, unknown>;
/** Columns the history never keeps (the change rows hold no wage, so neither an undo nor a restore can bring one back). */
const NOT_IN_HISTORY: Record<string, string[]> = { employment_contracts: ["hourly_wage_cents"] };
export function withoutPrivate(table: string, row: Row | undefined): Row | undefined {
  const drop = NOT_IN_HISTORY[table];
  if (!row || !drop) return row;
  return Object.fromEntries(Object.entries(row).filter(([k]) => !drop.includes(k)));
}
// The scope's helpers are typed per table; history works on any history
// table, so it goes through this one untyped view of them.
/* eslint-disable @typescript-eslint/no-explicit-any -- see the comment above */
type Loose = {
  selectFrom(t: string): any;
  insertInto(t: string, v: Row): any;
  updateTable(t: string): any;
  deleteFrom(t: string): any;
};
/* eslint-enable @typescript-eslint/no-explicit-any */
const loose = (s: CompanyScope) => s as unknown as Loose;

async function currentRow(scope: CompanyScope, table: string, id: string): Promise<Row | undefined> {
  return loose(scope).selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst();
}

async function record(
  scope: CompanyScope,
  ctx: ChangeContext,
  change: {
    entity: string;
    entityId: string;
    op: "create" | "update" | "delete";
    label: string;
    before?: Row;
    after?: Row;
    reverts?: string;
    source?: "undo";
  },
): Promise<string> {
  const id = crypto.randomUUID();
  await scope
    .insertInto("changes", {
      id,
      batch_id: ctx.batchId,
      user_id: ctx.userId,
      source: change.source ?? ctx.source,
      entity: change.entity,
      entity_id: change.entityId,
      op: change.op,
      label: change.label,
      before: change.before ? JSON.stringify(withoutPrivate(change.entity, change.before)) : null,
      after: change.after ? JSON.stringify(withoutPrivate(change.entity, change.after)) : null,
      reverts: change.reverts ?? null,
      at: ctx.now ?? Date.now(),
    })
    .execute();
  return id;
}

export async function createRow<T extends HistoryTable>(
  scope: CompanyScope,
  ctx: ChangeContext,
  table: T,
  row: Omit<Selectable<Database[T]>, "company_id">,
  label: string,
): Promise<string> {
  await loose(scope)
    .insertInto(table, row as Row)
    .execute();
  const after = await currentRow(scope, table, (row as Row).id as string);
  return record(scope, ctx, { entity: table, entityId: (row as Row).id as string, op: "create", label, after: after! });
}

export async function updateRow<T extends HistoryTable>(
  scope: CompanyScope,
  ctx: ChangeContext,
  table: T,
  id: string,
  patch: Partial<Omit<Selectable<Database[T]>, "id" | "company_id">>,
  label: string,
): Promise<string | null> {
  const before = await currentRow(scope, table, id);
  if (!before) return null;
  // Nothing to change (a request that named no field): not an error, and no history line.
  if (!Object.values(patch).some((v) => v !== undefined)) return null;
  await loose(scope).updateTable(table).set(patch).where("id", "=", id).execute();
  const after = await currentRow(scope, table, id);
  // A change to a column the history does not keep leaves no line.
  if (JSON.stringify(withoutPrivate(table, before)) === JSON.stringify(withoutPrivate(table, after))) return null;
  return record(scope, ctx, { entity: table, entityId: id, op: "update", label, before, after: after! });
}

export async function deleteRow<T extends HistoryTable>(
  scope: CompanyScope,
  ctx: ChangeContext,
  table: T,
  id: string,
  label: string,
): Promise<string | null> {
  const before = await currentRow(scope, table, id);
  if (!before) return null;
  await loose(scope).deleteFrom(table).where("id", "=", id).execute();
  return record(scope, ctx, { entity: table, entityId: id, op: "delete", label, before });
}

/**
 * Is the row as it was when the change was recorded? Only the columns the recording has are compared: a column an
 * update added later is not in old recordings, and its absence there is not a change by someone else.
 */
function sameAsRecorded(now: Row | undefined, recorded: Row | undefined): boolean {
  if (!now || !recorded) return !now && !recorded;
  return Object.keys(recorded).every((k) => JSON.stringify(now[k] ?? null) === JSON.stringify(recorded[k] ?? null));
}

/**
 * Names a line of history may still carry from before a table or column was renamed (the history is append-only, so such a line keeps the
 * old name): migration 0104 made the till's departments menu groups.
 */
const LEGACY_NAMES = {
  tables: { departments: "menu_groups" } as Record<string, string>,
  columns: { menu_items: { department_id: "menu_group_id" } } as Record<string, Record<string, string>>,
};
/** A recorded row with any old column names read as the current ones. */
function asNow(table: string, row: Row): Row {
  const renames = LEGACY_NAMES.columns[table];
  if (!renames) return row;
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [renames[k] ?? k, v]));
}

/**
 * Puts a row back the way it was before `changeId`. Refuses when the row
 * changed again since, instead of silently losing the newer edit. Undoing an
 * undo is a redo.
 */
export async function undoChange(scope: CompanyScope, ctx: ChangeContext, changeId: string): Promise<string> {
  const change = await scope.selectFrom("changes").selectAll().where("id", "=", changeId).executeTakeFirst();
  if (!change) throw new UndoRefusedError("That change does not exist.");
  const already = await scope.selectFrom("changes").select("id").where("reverts", "=", changeId).executeTakeFirst();
  if (already) throw new UndoRefusedError("That change was already undone.");

  const table = LEGACY_NAMES.tables[change.entity] ?? change.entity;
  const now = await currentRow(scope, table, change.entity_id);
  const expected = change.after ? asNow(table, JSON.parse(change.after) as Row) : undefined;
  if (!sameAsRecorded(now, expected)) throw new HistoryConflictError(change.label);

  const before = change.before ? asNow(table, JSON.parse(change.before) as Row) : undefined;
  const q = loose(scope);
  if (!before) await q.deleteFrom(table).where("id", "=", change.entity_id).execute();
  else if (!now) await q.insertInto(table, Object.fromEntries(Object.entries(before).filter(([k]) => k !== "company_id"))).execute();
  else {
    const { id: _id, company_id: _c, ...fields } = before;
    await q.updateTable(table).set(fields).where("id", "=", change.entity_id).execute();
  }
  const restored = await currentRow(scope, table, change.entity_id);
  const op = !before ? "delete" : !now ? "create" : "update";
  return record(scope, ctx, {
    entity: table,
    entityId: change.entity_id,
    op,
    label: change.label,
    source: "undo",
    reverts: changeId,
    ...(now ? { before: now } : {}),
    ...(restored ? { after: restored } : {}),
  });
}

/**
 * Undoes every change of one batch (one save), newest first, so a recipe and
 * its lines come back together. All or nothing: run it inside withCompany,
 * whose transaction rolls back if any change conflicts.
 */
export async function undoBatch(scope: CompanyScope, ctx: ChangeContext, batchId: string): Promise<string[]> {
  const changes = await scope
    .selectFrom("changes")
    .select(["id", "seq"])
    .where("batch_id", "=", batchId)
    .where("source", "!=", "undo")
    .orderBy("seq", "desc")
    .execute();
  if (changes.length === 0) throw new UndoRefusedError("Nothing to undo in that save.");
  const out: string[] = [];
  for (const c of changes) out.push(await undoChange(scope, ctx, c.id));
  return out;
}

export interface ChangeView {
  id: string;
  at: number;
  userId: string | null;
  source: string;
  entity: string;
  entityId: string;
  op: string;
  label: string;
  batchId: string;
  reverts: string | null;
  undone: boolean;
}

/** Newest first, with whether each change has been undone. */
export async function listChanges(
  scope: CompanyScope,
  opts: { entity?: string; entityId?: string; limit?: number } = {},
): Promise<ChangeView[]> {
  let q = scope
    .selectFrom("changes")
    .selectAll()
    .orderBy("seq", "desc")
    .limit(Math.min(opts.limit ?? 50, 500));
  if (opts.entity) q = q.where("entity", "=", opts.entity);
  if (opts.entityId) q = q.where("entity_id", "=", opts.entityId);
  const rows = await q.execute();
  const ids = rows.map((r) => r.id);
  const undone = new Set(
    ids.length ? (await scope.selectFrom("changes").select("reverts").where("reverts", "in", ids).execute()).map((r) => r.reverts) : [],
  );
  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    userId: r.user_id,
    source: r.source,
    entity: r.entity,
    entityId: r.entity_id,
    op: r.op,
    label: r.label,
    batchId: r.batch_id,
    reverts: r.reverts,
    undone: undone.has(r.id),
  }));
}

export interface BatchView {
  batchId: string;
  /** Where this save sits in the history; pass the last one shown as `before` for the next page. */
  seq: number;
  at: number;
  userId: string | null;
  source: string;
  /** "create" or "delete" when every change in the save did that, otherwise "update". */
  op: string;
  /** What the save touched, by label, first one first (a recipe before its lines). */
  labels: string[];
  entities: string[];
  changes: number;
  /** Every change in the save was undone. */
  undone: boolean;
  /** The save is itself an undo. */
  isUndo: boolean;
}

/**
 * Saves (batches), newest first: the change history screen shows one line per save.
 * Pages by save, however many rows a save wrote: `before` is the `seq` of the last save already shown.
 */
export async function listBatches(scope: CompanyScope, opts: { limit?: number; before?: number } = {}): Promise<BatchView[]> {
  const limit = Math.min(Math.max(1, opts.limit ?? 50), 200);
  let page = scope
    .selectFrom("changes")
    .select((eb) => ["batch_id", eb.fn.max("seq").as("last")])
    .groupBy("batch_id")
    .orderBy("last", "desc")
    .limit(limit);
  if (opts.before) page = page.having((eb) => eb.fn.max("seq"), "<", opts.before);
  const batches = await page.execute();
  if (!batches.length) return [];
  const found = await scope
    .selectFrom("changes")
    .selectAll()
    .where(
      "batch_id",
      "in",
      batches.map((b) => b.batch_id),
    )
    .orderBy("seq", "desc")
    .execute();
  const ids = found.map((r) => r.id);
  const reverted = new Set<string | null>();
  // In pieces: a save of a long recipe has many rows, and databases limit how many values one question takes.
  for (let i = 0; i < ids.length; i += 500)
    for (const r of await scope
      .selectFrom("changes")
      .select("reverts")
      .where("reverts", "in", ids.slice(i, i + 500))
      .execute())
      reverted.add(r.reverts);
  const byBatch = new Map<string, ChangeView[]>();
  for (const r of found) {
    const view: ChangeView = {
      id: r.id,
      at: r.at,
      userId: r.user_id,
      source: r.source,
      entity: r.entity,
      entityId: r.entity_id,
      op: r.op,
      label: r.label,
      batchId: r.batch_id,
      reverts: r.reverts,
      undone: reverted.has(r.id),
    };
    const list = byBatch.get(r.batch_id);
    if (list) list.push(view);
    else byBatch.set(r.batch_id, [view]);
  }
  const out: BatchView[] = [];
  for (const { batch_id: batchId, last } of batches) {
    const list = byBatch.get(batchId)!;
    const oldestFirst = [...list].reverse();
    const ops = new Set(list.map((r) => r.op));
    const isUndo = list.every((r) => r.source === "undo");
    out.push({
      batchId,
      seq: Number(last),
      at: list[0]!.at,
      userId: list[0]!.userId,
      source: isUndo ? "undo" : oldestFirst[0]!.source,
      op: ops.size === 1 ? [...ops][0]! : "update",
      labels: [...new Set(oldestFirst.map((r) => r.label))],
      entities: [...new Set(oldestFirst.map((r) => r.entity))],
      changes: list.length,
      undone: !isUndo && list.filter((r) => r.source !== "undo").every((r) => r.undone),
      isUndo,
    });
  }
  return out;
}

/**
 * History rows that are never trimmed, whatever their age: the price list's own history
 * (price history, price alerts and cost trends are read from the changes to `ingredients`).
 */
export const HISTORY_KEPT_FOREVER = ["ingredients"] as const;

/**
 * Removes history older than `before` (epoch ms), except what HISTORY_KEPT_FOREVER names.
 * A save older than that can no longer be shown or undone. Returns how many rows went.
 */
export async function pruneChanges(scope: CompanyScope, before: number): Promise<number> {
  const r = await scope
    .deleteFrom("changes")
    .where("at", "<", before)
    .where("entity", "not in", [...HISTORY_KEPT_FOREVER])
    .executeTakeFirst();
  return Number(r?.numDeletedRows ?? 0);
}

/**
 * Removes change rows written before that rule that still hold such a column (a wage on a contract). The history is never
 * rewritten (a trigger refuses it), so those lines go, as old history does when it is trimmed; later ones never held the
 * column. Safe to run again; answers how many it removed.
 */
export async function scrubHistory(scope: CompanyScope): Promise<number> {
  let removed = 0;
  for (const [table, columns] of Object.entries(NOT_IN_HISTORY)) {
    const rows = await scope.selectFrom("changes").select(["id", "before", "after"]).where("entity", "=", table).execute();
    const ids = rows.filter((r) => columns.some((c) => `${r.before ?? ""}${r.after ?? ""}`.includes(`"${c}"`))).map((r) => r.id);
    for (let i = 0; i < ids.length; i += 200) {
      await scope
        .deleteFrom("changes")
        .where("id", "in", ids.slice(i, i + 200))
        .execute();
    }
    removed += ids.length;
  }
  return removed;
}
