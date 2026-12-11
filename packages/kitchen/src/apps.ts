import type { CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Which apps a company uses, beside the phone app. Turning one off only
 * hides it (its data and API stay); later this is where a licence would
 * switch an app on. Kept in company_settings as "apps.<name>" = "1" or "0".
 */
export interface CompanyApps {
  inventory: boolean;
}

const DEFAULTS: CompanyApps = { inventory: true };
const NAMES = Object.keys(DEFAULTS) as (keyof CompanyApps)[];

export async function getCompanyApps(scope: CompanyScope): Promise<CompanyApps> {
  const rows = await scope
    .selectFrom("company_settings")
    .select(["key", "value"])
    .where(
      "key",
      "in",
      NAMES.map((n) => `apps.${n}`),
    )
    .execute();
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.key.slice(5) as keyof CompanyApps] = r.value === "1";
  return out;
}

export async function setCompanyApps(
  scope: CompanyScope,
  input: Partial<Record<keyof CompanyApps, unknown>>,
  now = Date.now(),
): Promise<CompanyApps> {
  for (const [name, on] of Object.entries(input ?? {})) {
    if (!NAMES.includes(name as keyof CompanyApps)) throw new InputError("That app doesn't exist.", name);
    if (typeof on !== "boolean") throw new InputError("Choose on or off.", name);
    const value = on ? "1" : "0";
    await scope
      .insertInto("company_settings", { key: `apps.${name}`, value, updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
      .execute();
  }
  return getCompanyApps(scope);
}
