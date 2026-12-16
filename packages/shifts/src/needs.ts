import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { shiftRows, type ShiftRow } from "./shifts.ts";
import { addDays, daysBetween, weekdayOf } from "./time.ts";

/*
 * Staffing needs: how many people a site needs in a position on each weekday. The roster marks a day as short
 * where fewer people are planned in that position than it needs. An open shift is not a person yet.
 */
export interface Need {
  positionId: string;
  /** 0 Monday … 6 Sunday. */
  weekday: number;
  count: number;
}
export const MAX_NEED = 99;

export async function listNeeds(scope: CompanyScope, siteId: string): Promise<Need[]> {
  const rows = await scope.selectFrom("staffing_needs").select(["position_id", "weekday", "count"]).where("site_id", "=", siteId).execute();
  return rows
    .map((r) => ({ positionId: r.position_id, weekday: r.weekday, count: r.count }))
    .sort((a, b) => a.positionId.localeCompare(b.positionId) || a.weekday - b.weekday);
}

/**
 * Sets a site's needs to the list given: a position and weekday not named, or named with 0, needs nobody.
 * Only what changed is written, so undo shows what the save really did.
 */
export async function setNeeds(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId?: unknown; needs?: unknown },
  now = Date.now(),
): Promise<Need[]> {
  const siteId = input.siteId == null || input.siteId === "" ? null : String(input.siteId);
  if (!siteId) throw new InputError("Choose the site.", "siteId");
  const site = await scope
    .selectFrom("sites")
    .select(["id", "name"])
    .where("id", "=", siteId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!site) throw new InputError("That site isn't in the list any more. Choose again.", "siteId");
  if (!Array.isArray(input.needs)) throw new InputError("Send the needs as a list.", "needs");
  const positions = new Map(
    (await scope.selectFrom("positions").select(["id", "name"]).where("archived_at", "is", null).execute()).map((p) => [p.id, p.name]),
  );
  const wanted = new Map<string, Need>();
  for (const raw of input.needs as Record<string, unknown>[]) {
    const positionId = String(raw?.positionId ?? "");
    if (!positions.has(positionId)) throw new InputError("That position isn't in the list any more. Open the screen again.", "needs");
    const weekday = raw.weekday;
    if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6)
      throw new InputError("A weekday is a number from 0 (Monday) to 6 (Sunday).", "needs");
    const count = raw.count ?? 0;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > MAX_NEED)
      throw new InputError(`Give the number of people as a whole number from 0 to ${MAX_NEED}.`, "needs", {
        key: "Give the number of people as a whole number from 0 to {{MAX_NEED}}.",
        values: { MAX_NEED },
      });
    wanted.set(`${positionId}|${weekday}`, { positionId, weekday, count });
  }
  const have = await scope
    .selectFrom("staffing_needs")
    .select(["id", "position_id", "weekday", "count"])
    .where("site_id", "=", siteId)
    .execute();
  const label = (positionId: string) => `Staffing need at ${site.name}: ${positions.get(positionId) ?? "a position"}`;
  for (const row of have) {
    const key = `${row.position_id}|${row.weekday}`;
    const want = wanted.get(key);
    wanted.delete(key);
    if (!want || want.count === 0) await deleteRow(scope, ctx, "staffing_needs", row.id, label(row.position_id));
    else if (want.count !== row.count) await updateRow(scope, ctx, "staffing_needs", row.id, { count: want.count }, label(row.position_id));
  }
  for (const want of wanted.values()) {
    if (want.count === 0) continue;
    await createRow(
      scope,
      ctx,
      "staffing_needs",
      { id: crypto.randomUUID(), site_id: siteId, position_id: want.positionId, weekday: want.weekday, count: want.count, created_at: now },
      label(want.positionId),
    );
  }
  return listNeeds(scope, siteId);
}

export interface Short {
  day: string;
  positionId: string;
  needed: number;
  planned: number;
}
/** Where fewer people are planned in a position than the day needs. Shifts taken off and open shifts don't count. */
export function shortOf(
  needs: Need[],
  shifts: Pick<ShiftRow, "day" | "position_id" | "staff_id" | "removed">[],
  from: string,
  to: string,
): Short[] {
  const planned = new Map<string, Set<string>>();
  for (const s of shifts) {
    if (s.removed || !s.staff_id || !s.position_id) continue;
    const key = `${s.day}|${s.position_id}`;
    planned.set(key, (planned.get(key) ?? new Set()).add(s.staff_id));
  }
  const out: Short[] = [];
  for (let i = 0; i <= daysBetween(from, to); i++) {
    const day = addDays(from, i);
    for (const n of needs) {
      if (n.weekday !== weekdayOf(day)) continue;
      const have = planned.get(`${day}|${n.positionId}`)?.size ?? 0;
      if (have < n.count) out.push({ day, positionId: n.positionId, needed: n.count, planned: have });
    }
  }
  return out;
}
export async function shortDays(scope: CompanyScope, opts: { siteId: string; from: string; to: string }): Promise<Short[]> {
  const needs = await listNeeds(scope, opts.siteId);
  if (needs.length === 0) return [];
  return shortOf(needs, await shiftRows(scope, opts), opts.from, opts.to);
}
