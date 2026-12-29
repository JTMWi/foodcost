import { sql } from "kysely";
import { InputError, type CompanyScope, type Db } from "@foodcost/db";
import { accessFor, loadStoredRoles, rolesOf } from "./access.ts";
import { providerOnly, signInMethodsOf } from "./sign-in-methods.ts";

/**
 * "Two-step sign-in to enter the back office" (ADR 0029): a choice of the business, off until an owner or admin
 * switches it on. Kept in company_settings as "backoffice.twoStep" = "1" or "0". While it is on, someone whose
 * account has no two-step sign-in is refused at the door and on the routes only the back office uses
 * (`apps/server/src/backoffice-routes.ts`); the phone app, where two-step sign-in is set up, stays open.
 */
export const BACK_OFFICE_TWO_STEP = "backoffice.twoStep";

export async function getBackOfficeTwoStep(scope: CompanyScope): Promise<boolean> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", BACK_OFFICE_TWO_STEP).executeTakeFirst();
  return row?.value === "1";
}

export async function setBackOfficeTwoStep(scope: CompanyScope, on: unknown, now = Date.now()): Promise<boolean> {
  if (typeof on !== "boolean") throw new InputError("Choose on or off.", "twoStep");
  const value = on ? "1" : "0";
  await scope
    .insertInto("company_settings", { key: BACK_OFFICE_TWO_STEP, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return on;
}

/**
 * Whether this account signs in with a second step: the app's own two-step sign-in, or a login with no password at all
 * that can only get in through a provider such as Google (ADR 0048: that sign-in counts as the second step).
 */
export async function hasTwoStep(db: Db, userId: string): Promise<boolean> {
  const { rows } = await sql<{ on: unknown }>`select "twoFactorEnabled" as "on" from users where id = ${userId}`.execute(db.kysely);
  const on = rows[0]?.on;
  if (on === true || on === 1 || on === "1") return true;
  return providerOnly((await signInMethodsOf(db, [userId])).get(userId));
}

/** The people of a business who may enter the back office and have no two-step sign-in: who the setting would stop. */
export async function entrantsWithoutTwoStep(db: Db, companyId: string): Promise<{ userId: string; name: string }[]> {
  const { rows } = await sql<{ id: string; name: string; role: string; on: unknown }>`
    select u.id, u.name, m.role, u."twoFactorEnabled" as "on" from memberships m join users u on u.id = m."userId"
    where m."organizationId" = ${companyId} order by u.name, u.id limit 500`.execute(db.kysely);
  const methods = await signInMethodsOf(
    db,
    rows.map((r) => r.id),
  );
  const without = rows.filter((r) => !(r.on === true || r.on === 1 || r.on === "1") && !providerOnly(methods.get(r.id)));
  const stored = await loadStoredRoles(db, companyId, [...new Set(without.flatMap((r) => rolesOf(r.role)))]);
  return without.filter((r) => accessFor(r.role, stored).has("backoffice", "enter")).map((r) => ({ userId: r.id, name: r.name }));
}
