import { InputError, type CompanyScope } from "@foodcost/db";
import { LICENCE_SETTING, licencePayloadOf, licenceState } from "./licence.ts";

/**
 * Which apps a business uses (ADR 0009, 0017): food costing (recipes, prices, menu and stock: the phone app),
 * the inventory app and shift planning. Kept in company_settings as "apps.<name>" = "1" or "0". A business that
 * has not chosen gets what the install is for (`START_APP`): food costing and inventory, or shift planning alone.
 *
 * Tasks is an add-on to shift planning that an owner or admin switches on; it starts off everywhere, and closes its
 * routes when off (like food costing). Food costing off also closes its routes (`apps/server/src/app-routes.ts`), so an
 * install that only plans shifts gives out no recipes, prices or stock. Data stays either way.
 *
 * Optional components (John, 2026-12-16): a business uses only the parts it needs and hides the rest. Stock, the store
 * screens and the till each have a switch of their own that closes their routes; `APP_NEEDS` says what a part stands on,
 * and a part whose need is off counts as off whatever was chosen for it. The owner of the business decides: there is no
 * licence key and no list per install.
 */
export interface CompanyApps {
  kitchen: boolean;
  /**
   * Stock (an add-on of food costing): places, counts, moves, waste, supplier orders, planned batches and the stock
   * reports. Off closes the stock routes; sales and what the kitchen finished are still written down, so the figures are
   * there when it is switched on again.
   */
  stock: boolean;
  /** The inventory app at /inventory/ (counting without signal). Hides only; part of stock. */
  inventory: boolean;
  shifts: boolean;
  /** An add-on of shift planning (ADR 0022): standard tasks, assigned to people and shifts. Off until chosen. */
  tasks: boolean;
  /**
   * The Dimona list of shift planning (what to declare, and what was marked as filed). On until a business that
   * does not use it hides it; hiding closes nothing and deletes nothing.
   */
  dimona: boolean;
  /** Store screens (ADR 0029): paired screens and what they show, menus on screens, the clock kiosk. Off closes them. */
  screens: boolean;
  /** Our own till (ADR 0011): the hub's routes, the Till page and menu versions. Off closes them; an add-on of food costing. */
  till: boolean;
  /**
   * Accounting (ADR 0035): the books of the business. Stands on nothing, so it runs alone; links to the other parts
   * appear when both are on. Off until an owner chooses it, and off closes its routes. Data stays.
   */
  accounting: boolean;
  /**
   * The floor plan and reservations (ADR 0037): zones and tables with their seats per site, and the bookings staff take by phone.
   * Stands on nothing, so it runs alone; links to the other parts appear when both are on. Off closes its routes; data stays.
   */
  floor: boolean;
  /**
   * Quotes for customers (ADR 0038): priced offers for groups, events and catering, from the menu and its costing. Stands on food
   * costing. Off until an owner chooses it; off closes its routes. Data stays.
   */
  quotes: boolean;
  /**
   * Price requests to suppliers (ADR 0039): one list of ingredients asked of several suppliers, and what they answer. Stands on food
   * costing. Off until an owner chooses it; off closes its routes. Data stays.
   */
  requests: boolean;
  /**
   * Guest loyalty (ADR 0040): a card in the guest's phone that collects points or stamps. Stands on nothing, so it runs alone; links to the
   * till and the guest's page appear when both are on. On until switched off; off closes its routes. Data stays.
   */
  loyalty: boolean;
  /**
   * Orders from guests on the web (ADR 0042): a public ordering page per site, whose orders land as kitchen orders. Stands on food
   * costing and stock. Off until an owner chooses it; off closes its routes and its public pages. Data stays.
   */
  online: boolean;
  /**
   * Equipment rental, the product RentOut (ADR 0044): assets, bookings and what goes with them. Stands on nothing. It is on only in an
   * install made for it (`START_APP=rental`) and has no switch in the Apps screen of the other installs. Off closes its routes. Data stays.
   */
  rental: boolean;
  /**
   * The meal plan (John, 29 Dec): a week planner of what is cooked for which meal, with costs and allergens per day. Stands on food costing.
   * Off until an owner chooses it; off closes its routes. Data stays.
   */
  mealplan: boolean;
  /**
   * The template editor (ADR 0050, fifth step; ADR 0034 amendment of 1 Jan 2027): the editor, the template library and a live
   * template of the business's own. Stands on nothing and nothing stands on it. Off until chosen; where the server has a public key
   * for licence codes (`TEMPLATES_LICENCE_PUBLIC_KEY`) it is switched on by entering a code, and it is off again once the code's
   * end day has passed. The gallery and the standard templates are not part of it, and a live template keeps being drawn: off
   * closes only the editing. Data stays.
   */
  templates: boolean;
  /**
   * Food safety (John, 1 Jan 2027): the records a food business keeps for the FAVV, starting with temperature checks. An add-on of Stock.
   * On until switched off; off closes its routes. Data stays.
   */
  foodsafety: boolean;
}
/** What the install opens with, and so what a business that has not chosen uses. */
export type StartApp = "kitchen" | "shifts" | "rental" | "stock";

/** What an install is called when nobody typed a name (`PRODUCT_NAME`): the product the install is for. */
export const defaultProductName = (start: StartApp | undefined): string =>
  start === "shifts" ? "Shifty" : start === "rental" ? "RentOut" : start === "stock" ? "Stock" : "Foodcost";

export const APP_NAMES = [
  "kitchen",
  "stock",
  "inventory",
  "shifts",
  "tasks",
  "dimona",
  "screens",
  "till",
  "accounting",
  "floor",
  "quotes",
  "requests",
  "loyalty",
  "online",
  "rental",
  "mealplan",
  "templates",
  "foodsafety",
] as const;
/**
 * What each part stands on. A part is on only while everything it needs is on: stock counts what food costing keeps, the
 * inventory app is a way to count stock, tasks hang on the roster, and a till sells the menu food costing holds.
 * `dimona` only says whether the list is hidden, so it is given as chosen.
 */
export const APP_NEEDS: Record<keyof CompanyApps, readonly (keyof CompanyApps)[]> = {
  kitchen: [],
  stock: ["kitchen"],
  inventory: ["stock"],
  shifts: [],
  tasks: ["shifts"],
  dimona: [],
  screens: [],
  till: ["kitchen"],
  accounting: [],
  floor: [],
  quotes: ["kitchen"],
  requests: ["kitchen"],
  loyalty: [],
  online: ["kitchen", "stock"],
  rental: [],
  mealplan: ["kitchen"],
  templates: [],
  foodsafety: ["stock"],
};
/**
 * The switches that existed before optional parts start on, so a business that never chose keeps everything it had.
 * Accounting is new and starts off until an owner chooses it.
 */
export const appDefaults = (start: StartApp): CompanyApps =>
  start === "stock"
    ? {
        kitchen: false,
        stock: true,
        inventory: true,
        shifts: false,
        tasks: false,
        dimona: false,
        screens: false,
        till: false,
        accounting: false,
        floor: false,
        quotes: false,
        requests: false,
        loyalty: false,
        online: false,
        rental: false,
        mealplan: false,
        templates: false,
        foodsafety: true,
      }
    : start === "rental"
      ? {
          kitchen: false,
          stock: false,
          inventory: false,
          shifts: false,
          tasks: false,
          dimona: false,
          screens: false,
          till: false,
          accounting: false,
          floor: false,
          quotes: false,
          requests: false,
          loyalty: false,
          online: false,
          rental: true,
          mealplan: false,
          templates: false,
          foodsafety: false,
        }
      : start === "shifts"
        ? {
            kitchen: false,
            stock: false,
            inventory: false,
            shifts: true,
            tasks: false,
            dimona: true,
            screens: true,
            till: false,
            accounting: false,
            floor: false,
            quotes: false,
            requests: false,
            loyalty: false,
            online: false,
            rental: false,
            mealplan: false,
            templates: false,
            foodsafety: false,
          }
        : {
            kitchen: true,
            stock: true,
            inventory: true,
            shifts: false,
            tasks: false,
            dimona: true,
            screens: true,
            till: true,
            accounting: false,
            floor: true,
            quotes: false,
            requests: false,
            loyalty: true,
            online: false,
            rental: false,
            mealplan: false,
            templates: false,
            foodsafety: true,
          };

/** What was chosen, with every part whose need is off switched off (needs of needs too). */
export const needsOf = (name: keyof CompanyApps, start?: StartApp): readonly (keyof CompanyApps)[] =>
  // An install made for stock alone keeps its own ingredient and supplier list, so stock stands on nothing there (ADR 0046).
  start === "stock" && name === "stock" ? [] : APP_NEEDS[name];

export function withNeeds(chosen: CompanyApps, start?: StartApp): CompanyApps {
  const out = { ...chosen };
  const on = (name: keyof CompanyApps): boolean => chosen[name] && needsOf(name, start).every(on);
  for (const name of APP_NAMES) out[name] = on(name);
  return out;
}

async function chosen(scope: CompanyScope, start: StartApp): Promise<{ apps: CompanyApps; licence: string | null }> {
  const rows = await scope
    .selectFrom("company_settings")
    .select(["key", "value"])
    .where("key", "in", [...APP_NAMES.map((n) => `apps.${n}`), LICENCE_SETTING])
    .execute();
  const apps = appDefaults(start);
  let licence: string | null = null;
  for (const r of rows) {
    if (r.key === LICENCE_SETTING) licence = r.value;
    else apps[r.key.slice(5) as keyof CompanyApps] = r.value === "1";
  }
  return { apps, licence };
}

/**
 * The parts as they are now. The template editor is also off once the end day of the licence code the business entered has passed;
 * whether a code is needed at all is the server's to know (its public key), so the route that switches the part on asks for it.
 */
export async function getCompanyApps(scope: CompanyScope, start: StartApp = "kitchen", now = Date.now()): Promise<CompanyApps> {
  const { apps, licence } = await chosen(scope, start);
  const out = withNeeds(apps, start);
  const payload = licencePayloadOf(licence);
  if (out.templates && payload && licenceState(payload, now).ended) out.templates = false;
  return out;
}

export async function setCompanyApps(
  scope: CompanyScope,
  input: Partial<Record<keyof CompanyApps, unknown>>,
  start: StartApp = "kitchen",
  now = Date.now(),
): Promise<CompanyApps> {
  const { apps: next } = await chosen(scope, start);
  const changed: (keyof CompanyApps)[] = [];
  for (const [name, on] of Object.entries(input ?? {})) {
    if (!(APP_NAMES as readonly string[]).includes(name)) throw new InputError("That app doesn't exist.", name);
    if (typeof on !== "boolean") throw new InputError("Choose on or off.", name);
    next[name as keyof CompanyApps] = on;
    changed.push(name as keyof CompanyApps);
  }
  if (start === "rental" && !next.rental && !next.kitchen && !next.shifts)
    throw new InputError("Keep rental on: with it off there is nothing left to open.", changed[0]);
  if (start === "stock" && !next.stock && !next.kitchen && !next.shifts)
    throw new InputError("Keep stock on: with it off there is nothing left to open.", changed[0]);
  if (!next.kitchen && !next.shifts && !next.rental && !(start === "stock" && next.stock))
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
