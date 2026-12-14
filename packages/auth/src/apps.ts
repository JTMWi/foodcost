import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * Which apps a business uses (ADR 0009, 0017): food costing (recipes, prices, menu and stock: the phone app),
 * the inventory app and shift planning. Kept in company_settings as "apps.<name>" = "1" or "0". A business that
 * has not chosen gets what the install is for (`START_APP`): food costing and inventory, or shift planning alone.
 *
 * Tasks is an add-on to shift planning that an owner or admin switches on; it starts off everywhere, and closes its
 * routes when off (like food costing). Inventory hides only; food costing off also closes its routes (`apps/server/src/app-routes.ts`), so an
 * install that only plans shifts gives out no recipes, prices or stock. Data stays either way. Later this is
 * where a licence would switch an app on.
 */
export interface CompanyApps {
  kitchen: boolean;
  inventory: boolean;
  shifts: boolean;
  /** An add-on of shift planning (ADR 0022): standard tasks, assigned to people and shifts. Off until chosen. */
  tasks: boolean;
  /**
   * The Dimona list of shift planning (what to declare, and what was marked as filed). On until a business that
   * does not use it hides it; hiding closes nothing and deletes nothing.
   */
  dimona: boolean;
}
/** What the install opens with, and so what a business that has not chosen uses. */
export type StartApp = "kitchen" | "shifts";

export const APP_NAMES = ["kitchen", "inventory", "shifts", "tasks", "dimona"] as const;
export const appDefaults = (start: StartApp): CompanyApps =>
  start === "shifts"
    ? { kitchen: false, inventory: false, shifts: true, tasks: false, dimona: true }
    : { kitchen: true, inventory: true, shifts: false, tasks: false, dimona: true };

async function chosen(scope: CompanyScope, start: StartApp): Promise<CompanyApps> {
  const rows = await scope
    .selectFrom("company_settings")
    .select(["key", "value"])
    .where(
      "key",
      "in",
      APP_NAMES.map((n) => `apps.${n}`),
    )
    .execute();
  const out = appDefaults(start);
  for (const r of rows) out[r.key.slice(5) as keyof CompanyApps] = r.value === "1";
  return out;
}

export async function getCompanyApps(scope: CompanyScope, start: StartApp = "kitchen"): Promise<CompanyApps> {
  const apps = await chosen(scope, start);
  // The inventory app counts what food costing keeps: without food costing there is nothing to count.
  // Tasks hang on the roster: without shift planning there is nothing to hang them on.
  // `dimona` only says whether the list is hidden, so it is given as chosen.
  return { ...apps, inventory: apps.inventory && apps.kitchen, tasks: apps.tasks && apps.shifts };
}

export async function setCompanyApps(
  scope: CompanyScope,
  input: Partial<Record<keyof CompanyApps, unknown>>,
  start: StartApp = "kitchen",
  now = Date.now(),
): Promise<CompanyApps> {
  const next = await chosen(scope, start);
  const changed: (keyof CompanyApps)[] = [];
  for (const [name, on] of Object.entries(input ?? {})) {
    if (!(APP_NAMES as readonly string[]).includes(name)) throw new InputError("That app doesn't exist.", name);
    if (typeof on !== "boolean") throw new InputError("Choose on or off.", name);
    next[name as keyof CompanyApps] = on;
    changed.push(name as keyof CompanyApps);
  }
  if (!next.kitchen && !next.shifts)
    throw new InputError("Keep food costing or shift planning on: with both off there is nothing left to open.", changed[0]);
  for (const name of changed) {
    const value = next[name] ? "1" : "0";
    await scope
      .insertInto("company_settings", { key: `apps.${name}`, value, updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
      .execute();
  }
  return getCompanyApps(scope, start);
}
