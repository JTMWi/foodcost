import type { KeyObject } from "node:crypto";
import type { Context, Hono, Next } from "hono";
import {
  LICENCE_WARN_DAYS,
  getCompanyApps,
  getLicence,
  licencePayloadOf,
  licenceState,
  licenceVat,
  needsOf,
  readLicence,
  setCompanyApps,
  setLicence,
  type CompanyApps,
  type LicenceState,
  type StartApp,
} from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Which apps a business uses (ADR 0009, 0017), and the gate that goes with it: a route that belongs to an app
 * that is switched off answers 403, so an install that only plans shifts gives out no recipe, price or stock,
 * whatever the screens show. What every app shares (account, team, sites, backups, history, options) is always open.
 */
const SHARED =
  /^\/(apps|options|team|roles|confirm-password|security-log|api-tokens|history|backups|sites|server-settings|backoffice|home-layout|looks?|template|language|texts|push|partners)(\/|$)/;
/**
 * The template editor (ADR 0050, fifth step): the library of templates. The live template (`/template`) stays shared, because every
 * page reads it and "back to the standard arrangement" is free; setting a template of the business's own asks the part inside the route.
 */
const TEMPLATES = /^\/templates(\/|$)/;
const SHIFTS =
  /^\/(people|positions|roster|shifts|shift-requests|availability|time-off|my|dimona|clock|mail|swaps|announcements|absences|timesheets|attendance|hours-export)(\/|$)/;
/** The tasks add-on (ADR 0022): needs shift planning too, which a path of its own already asks for. */
const TASKS = /^\/(tasks|my\/tasks)(\/|$)/;
/** Stock, an add-on of food costing: places, counts, moves, supplier orders, planned batches, stock reports. */
const STOCK = /^\/(stock|stocktakes)(\/|$)/;
/**
 * What only makes sense with recipes: planned batches, asks between sites and the order notes that read plans. Stock alone
 * (`START_APP=stock`, ADR 0046) never opens them; in every other install food costing is on whenever stock is.
 */
const STOCK_RECIPES = /^\/stock\/(production|production-asks|orders\/plan-notes)(\/|$)/;
/**
 * The ingredient and supplier list that stock counts, orders and values: open while food costing or stock is on. What reads
 * recipes from it (`used-in`) stays with food costing.
 */
const LIST_FOR_STOCK = /^\/(ingredients|vendors|vendor-papers|groups|barcodes)(\/|$)/;
const LIST_NEEDS_RECIPES = /^\/ingredients\/[^/]+\/used-in(\/|$)/;
/** Our own till's side of the back office: enrolled hubs, the till fields of dishes, published menu versions. */
const TILL = /^\/(tills|menu-versions)(\/|$)/;
/** The floor plan and reservations (ADR 0037). Stands on nothing, so it is closed or open whatever else is on. */
const FLOOR = /^\/floor(\/|$)/;
/** Quotes for customers (ADR 0038). They stand on food costing, which `APP_NEEDS` already says, so a quote is closed while it is off. */
const QUOTES = /^\/(quotes|quote-contacts)(\/|$)/;
/** Price requests to suppliers (ADR 0039). They stand on food costing, which `APP_NEEDS` says. */
const REQUESTS = /^\/price-requests(\/|$)/;
/** The meal plan (John, 29 Dec). It stands on food costing, which `APP_NEEDS` says. */
const MEALPLAN = /^\/mealplan(\/|$)/;
/** Food safety records (John, 1 Jan 2027): temperature checks first. It stands on stock, which `APP_NEEDS` says. */
const FOODSAFETY = /^\/food-safety(\/|$)/;
/** Draft supplier orders from the answers join price requests and stock: they are there only while both are on. */
const REQUESTS_ORDERS = /^\/price-requests\/[^/]+\/orders(\/|$)/;
/** Guest loyalty (ADR 0040). Stands on nothing, so it is closed or open whatever else is on. */
const LOYALTY = /^\/loyalty(\/|$)/;
/** Orders from guests on the web (ADR 0042), the staff side: the pages' switches and the list of orders. Stands on food costing and stock. */
const ONLINE = /^\/online(\/|$)/;
/** Equipment rental, RentOut (ADR 0044). Stands on nothing, so it is closed or open whatever else is on. */
const RENTAL = /^\/rental(\/|$)/;
/** Accounting (ADR 0035): the books. Stands on nothing, so it is closed or open whatever else is on. */
const ACCOUNTING = /^\/books(\/|$)/;
/** Starting a bill from an imported invoice joins accounting and food costing: it is there only while both are on. */
/** Takings from the till joins accounting and the till (which stands on food costing). */
const ACCOUNTING_FROM_TILL = /^\/books\/(takings\/from-till|figures\/till|cash\/till-counts)(\/|$)/;
const ACCOUNTING_FROM_INVOICE = /^\/books\/from-invoice(\/|$)/;
/** Store screens in the back office: pairing and settings, and their pictures. */
const SCREENS = /^\/screens(\/|$)/;
/** The menus and schedules a screen shows are made of dishes: they need the store screens and food costing both. */
const SCREEN_MENUS = /^\/(menus|menu-schedules|menu-logo)(\/|$)/;

/**
 * The apps a path belongs to; none for what every app shares. Anything not named is food costing. Stock and the till
 * need food costing (`APP_NEEDS`), so they are off whenever it is; store screens stand on nothing.
 */
export function appsOfPath(path: string): (keyof CompanyApps)[] {
  const p = path.replace(/^\/api\/(kitchen|v1)(?=\/|$)/, "");
  if (SHARED.test(p)) return [];
  if (TEMPLATES.test(p)) return ["templates"];
  if (FLOOR.test(p)) return ["floor"];
  if (LOYALTY.test(p)) return ["loyalty"];
  if (RENTAL.test(p)) return ["rental"];
  if (ONLINE.test(p)) return ["online"];
  if (QUOTES.test(p)) return ["quotes"];
  if (MEALPLAN.test(p)) return ["mealplan"];
  if (FOODSAFETY.test(p)) return ["foodsafety"];
  if (REQUESTS_ORDERS.test(p)) return ["requests", "stock"];
  if (REQUESTS.test(p)) return ["requests"];
  if (ACCOUNTING_FROM_TILL.test(p)) return ["accounting", "till"];
  if (ACCOUNTING_FROM_INVOICE.test(p)) return ["accounting", "kitchen"];
  if (ACCOUNTING.test(p)) return ["accounting"];
  if (SCREENS.test(p)) return ["screens"];
  if (SCREEN_MENUS.test(p)) return ["kitchen", "screens"];
  if (TASKS.test(p)) return ["tasks"];
  if (SHIFTS.test(p)) return ["shifts"];
  if (STOCK_RECIPES.test(p)) return ["kitchen", "stock"];
  return [STOCK.test(p) ? "stock" : TILL.test(p) ? "till" : "kitchen"];
}
/** The first app a path asks for (the one a refusal names while it is off); null for what every app shares. */
/** True for the paths that food costing or stock alone may open (the shared ingredient and supplier list). */
export const isStockList = (path: string): boolean => {
  const p = path.replace(/^\/api\/(kitchen|v1)(?=\/|$)/, "");
  return LIST_FOR_STOCK.test(p) && !LIST_NEEDS_RECIPES.test(p);
};
export const appOfPath = (path: string): keyof CompanyApps | null => appsOfPath(path)[0] ?? null;

const OFF: Record<keyof CompanyApps, string> = {
  kitchen: "Food costing is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  stock: "Stock is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  screens: "Store screens are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  till: "The till is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  accounting: "Accounting is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  floor:
    "The floor plan and reservations are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  loyalty: "Guest loyalty is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  quotes: "Quotes are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  online:
    "Orders from guests on the web are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  rental: "Rental is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  foodsafety: "Food safety is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  mealplan: "The meal plan is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  templates:
    "The template editor is switched off for this business. An owner or admin can switch it on in the back office, Apps, with its licence code where one is needed.",
  requests: "Price requests are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  inventory: "The Stock app is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  shifts: "Shift planning is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  tasks: "Tasks are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  // No path belongs to it (hiding the Dimona list closes nothing); the line keeps the list of apps whole.
  dimona: "The Dimona list is hidden for this business. An owner or admin can show it again in the back office, Apps.",
};

/** The answer of a route that finds its part off after the gate let the path through (a part asked per method). */
export const partOff = (c: Context<Env>, part: keyof CompanyApps) => c.json({ error: OFF[part], appOff: part }, 403);

/** The licence code of the template editor (ADR 0050, fifth step), as the routes need it: the server's public key, or null. */
export interface LicenceKeys {
  publicKey: KeyObject | null;
}

export function appRoutes(app: Hono<Env>, k: Kit, startApp: StartApp, licence: LicenceKeys = { publicKey: null }) {
  const { db, allowed, refuse, run, body, log } = k;

  app.use(async (c: Context<Env>, next: Next) => {
    // The ingredient and supplier list belongs to food costing and to stock: either one opens it.
    const needs = isStockList(c.req.path) ? [] : appsOfPath(c.req.path);
    if (isStockList(c.req.path)) {
      const apps = await run(c, (s) => getCompanyApps(s, startApp));
      if (!apps.kitchen && !apps.stock) {
        // Where stock stands alone it is the switch to look at; everywhere else food costing is, as it was before.
        const cause = startApp === "stock" ? "stock" : "kitchen";
        return c.json({ error: OFF[cause], appOff: cause }, 403);
      }
    }
    if (needs.length) {
      const apps = await run(c, (s) => getCompanyApps(s, startApp));
      const off = needs.find((n) => !apps[n]);
      // A part that is off because what it stands on is off says so: that is the switch to look at.
      if (off) {
        // Down to the bottom: a part that stands on stock, which stands on food costing, names food costing when that is the one off.
        let cause: keyof CompanyApps = off;
        for (let next = needsOf(cause, startApp).find((n) => !apps[n]); next; next = needsOf(cause, startApp).find((n) => !apps[n]))
          cause = next;
        return c.json({ error: OFF[cause], appOff: cause }, 403);
      }
    }
    await next();
  });

  // What an answer says about the apps: rental (RentOut) is named only where it is on, so every other install's answer reads as before.
  const said = (apps: CompanyApps): Partial<CompanyApps> => {
    const { rental, ...rest } = apps;
    return rental ? apps : rest;
  };
  // Everyone in the business may read it: the screens show only the apps that are on.
  app.get("/apps", async (c) => c.json(said(await run(c, (s) => getCompanyApps(s, startApp)))));
  /** What the business's code says today: null without one or with one that no longer reads as a code. */
  const stateOf = async (c: Context<Env>): Promise<LicenceState | null> => {
    const payload = licencePayloadOf(await run(c, getLicence));
    return payload ? licenceState(payload) : null;
  };
  app.put("/apps", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<Partial<Record<keyof CompanyApps, unknown>>>(c);
    // Where this server checks licence codes, the template editor goes on by entering one (`POST /apps/licence`), never by the switch alone.
    if (input?.templates === true && licence.publicKey) {
      const state = await stateOf(c);
      if (!state) throw new InputError("Enter the licence code of the template editor first.", "templates");
      if (state.ended)
        throw new InputError(`The licence code of the template editor ended on ${state.until}. Enter a new one.`, "templates");
    }
    const before = await run(c, (s) => getCompanyApps(s, startApp));
    const after = await run(c, (s) => setCompanyApps(s, input, startApp));
    // Switching an app closes or opens its routes for everyone in the business: worth a line in the log.
    const changed = (Object.keys(after) as (keyof CompanyApps)[]).filter((n) => after[n] !== before[n]);
    if (changed.length) await log(c, "apps.changed", Object.fromEntries(changed.map((n) => [n, after[n]])));
    return c.json(said(after));
  });

  /**
   * The licence of the template editor (ADR 0050, fifth step; ADR 0034 amendment): whether this server asks for a code at all, what the
   * entered one says, and how soon it ends. For the Apps page, so `settings write`.
   */
  const licenceAnswer = async (c: Context<Env>) => {
    const state = await stateOf(c);
    return { needed: licence.publicKey !== null, licence: state, endsSoon: state?.daysLeft != null && state.daysLeft <= LICENCE_WARN_DAYS };
  };
  app.get("/apps/licence", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json(await licenceAnswer(c));
  });
  /**
   * Enters a code: its signature is checked against the server's public key, the VAT number in it against the business's own, and a
   * code that has already ended is refused. A good code is kept and switches the part on; the security log gets a line (never the code).
   */
  app.post("/apps/licence", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const { code } = await body<{ code?: unknown }>(c);
    const payload = readLicence(code, licence.publicKey);
    const state = licenceState(payload);
    if (state.ended) throw new InputError(`That licence code ended on ${payload.until}. Ask for a new one.`, "code");
    if (payload.vat) {
      // The business's own number is on its company row, read outside the company transaction like the options do.
      const company = await db.kysely
        .selectFrom("companies")
        .select("vat_number")
        .where("id", "=", c.get("member").companyId)
        .executeTakeFirstOrThrow();
      const own = licenceVat(company.vat_number);
      if (own !== payload.vat)
        throw new InputError(
          own
            ? `That licence code is for the business with VAT number ${payload.vat}; this business has ${own}.`
            : `That licence code is for the business with VAT number ${payload.vat}. Type the VAT number of this business under Business options first.`,
          "code",
        );
    }
    await run(c, async (s) => {
      await setLicence(s, (code as string).trim());
      await setCompanyApps(s, { templates: true }, startApp);
    });
    await log(c, "licence.entered", { product: payload.product, customer: payload.customer, until: payload.until });
    return c.json({ ...(await licenceAnswer(c)), apps: said(await run(c, (s) => getCompanyApps(s, startApp))) });
  });
}
