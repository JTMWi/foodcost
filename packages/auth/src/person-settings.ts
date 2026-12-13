import type { CompanyScope } from "@foodcost/db";

/**
 * What a person chooses for themselves in one business (ADR 0028), kept in `person_settings`: per person, not per phone.
 * Only the keys listed here exist, so a body can never write an arbitrary key.
 * - `recipe.showNutrition`: "1" or "0", whether nutrition is drawn on recipes and dishes. No row: the person has not chosen.
 */
export const PERSON_KEYS = ["recipe.showNutrition"] as const;
export type PersonKey = (typeof PERSON_KEYS)[number];

export async function getPersonSetting(scope: CompanyScope, userId: string, key: PersonKey): Promise<string | null> {
  const row = await scope
    .selectFrom("person_settings")
    .select("value")
    .where("user_id", "=", userId)
    .where("key", "=", key)
    .executeTakeFirst();
  return row?.value ?? null;
}

/** Saves a choice; `null` takes it back (the person has not chosen again). */
export async function setPersonSetting(scope: CompanyScope, userId: string, key: PersonKey, value: string | null, now = Date.now()) {
  if (value === null) {
    await scope.deleteFrom("person_settings").where("user_id", "=", userId).where("key", "=", key).execute();
    return;
  }
  await scope
    .insertInto("person_settings", { user_id: userId, key, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "user_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}
