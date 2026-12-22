import { InputError, type CompanyScope } from "@foodcost/db";
import { siteOf } from "./plan.ts";

/*
 * How big the plan is in real life. A plan is a square box (see `ROOM` in plan.ts); the business says how many metres that box
 * is across, per site, and every size on the screen is worked out from it. It is only for showing: nothing on the plan is stored in
 * metres, so changing it moves and resizes nothing. A company setting (`floor.size`, one JSON of metres by site), not a column.
 */
const KEY = "floor.size";
export const WIDTH_DEFAULT_M = 12;
export const WIDTH_MIN_M = 2;
export const WIDTH_MAX_M = 100;

async function read(scope: CompanyScope): Promise<Record<string, number>> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  if (!row) return {};
  try {
    const parsed: unknown = JSON.parse(row.value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Metres across the whole plan of a site: the business's figure, else 12. */
export async function getPlanWidth(scope: CompanyScope, siteId: string): Promise<number> {
  const n = (await read(scope))[siteId];
  return typeof n === "number" && n >= WIDTH_MIN_M && n <= WIDTH_MAX_M ? n : WIDTH_DEFAULT_M;
}

/** Saves the metres across the plan of a site (a number from 2 to 100, halves allowed). */
export async function setPlanWidth(scope: CompanyScope, input: { siteId?: unknown; widthM?: unknown }, now = Date.now()): Promise<number> {
  const site = await siteOf(scope, input.siteId);
  const n = Number(input.widthM);
  if (typeof input.widthM === "boolean" || input.widthM === "" || !Number.isFinite(n) || n < WIDTH_MIN_M || n > WIDTH_MAX_M)
    throw new InputError(`Type how many metres the plan is across, from ${WIDTH_MIN_M} to ${WIDTH_MAX_M}.`, "widthM", {
      key: "Type how many metres the plan is across, from {{WIDTH_MIN_M}} to {{WIDTH_MAX_M}}.",
      values: { WIDTH_MIN_M, WIDTH_MAX_M },
    });
  const whole = Math.round(n * 2) / 2;
  const value = JSON.stringify({ ...(await read(scope)), [site]: whole });
  await scope
    .insertInto("company_settings", { key: KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return whole;
}
