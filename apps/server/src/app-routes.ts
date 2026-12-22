import type { Context, Hono, Next } from "hono";
import { APP_NEEDS, getCompanyApps, setCompanyApps, type CompanyApps, type StartApp } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Which apps a business uses (ADR 0009, 0017), and the gate that goes with it: a route that belongs to an app
 * that is switched off answers 403, so an install that only plans shifts gives out no recipe, price or stock,
 * whatever the screens show. What every app shares (account, team, sites, backups, history, options) is always open.
 */
const SHARED =
  /^\/(apps|options|team|roles|confirm-password|security-log|api-tokens|history|backups|sites|server-settings|backoffice|home-layout|language|texts|push)(\/|$)/;
const SHIFTS =
  /^\/(people|positions|roster|shifts|shift-requests|availability|time-off|my|dimona|clock|mail|swaps|announcements|absences|timesheets|attendance|hours-export)(\/|$)/;
/** The tasks add-on (ADR 0022): needs shift planning too, which a path of its own already asks for. */
const TASKS = /^\/(tasks|my\/tasks)(\/|$)/;
/** Stock, an add-on of food costing: places, counts, moves, supplier orders, planned batches, stock reports. */
const STOCK = /^\/(stock|stocktakes)(\/|$)/;
/** Our own till's side of the back office: enrolled hubs, the till fields of dishes, published menu versions. */
const TILL = /^\/(tills|menu-versions)(\/|$)/;
/** The floor plan and reservations (ADR 0037). Stands on nothing, so it is closed or open whatever else is on. */
const FLOOR = /^\/floor(\/|$)/;
/** Quotes for customers (ADR 0038). They stand on food costing, which `APP_NEEDS` already says, so a quote is closed while it is off. */
const QUOTES = /^\/(quotes|quote-contacts)(\/|$)/;
/** Price requests to suppliers (ADR 0039). They stand on food costing, which `APP_NEEDS` says. */
const REQUESTS = /^\/price-requests(\/|$)/;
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
  if (FLOOR.test(p)) return ["floor"];
  if (LOYALTY.test(p)) return ["loyalty"];
  if (RENTAL.test(p)) return ["rental"];
  if (ONLINE.test(p)) return ["online"];
  if (QUOTES.test(p)) return ["quotes"];
  if (REQUESTS_ORDERS.test(p)) return ["requests", "stock"];
  if (REQUESTS.test(p)) return ["requests"];
  if (ACCOUNTING_FROM_TILL.test(p)) return ["accounting", "till"];
  if (ACCOUNTING_FROM_INVOICE.test(p)) return ["accounting", "kitchen"];
  if (ACCOUNTING.test(p)) return ["accounting"];
  if (SCREENS.test(p)) return ["screens"];
  if (SCREEN_MENUS.test(p)) return ["kitchen", "screens"];
  if (TASKS.test(p)) return ["tasks"];
  if (SHIFTS.test(p)) return ["shifts"];
  return [STOCK.test(p) ? "stock" : TILL.test(p) ? "till" : "kitchen"];
}
/** The first app a path asks for (the one a refusal names while it is off); null for what every app shares. */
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
  requests: "Price requests are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  inventory: "The Stock app is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  shifts: "Shift planning is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  tasks: "Tasks are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  // No path belongs to it (hiding the Dimona list closes nothing); the line keeps the list of apps whole.
  dimona: "The Dimona list is hidden for this business. An owner or admin can show it again in the back office, Apps.",
};

export function appRoutes(app: Hono<Env>, k: Kit, startApp: StartApp) {
  const { allowed, refuse, run, body, log } = k;

  app.use(async (c: Context<Env>, next: Next) => {
    const needs = appsOfPath(c.req.path);
    if (needs.length) {
      const apps = await run(c, (s) => getCompanyApps(s, startApp));
      const off = needs.find((n) => !apps[n]);
      // A part that is off because what it stands on is off says so: that is the switch to look at.
      if (off) {
        const cause = APP_NEEDS[off].find((n) => !apps[n]) ?? off;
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
  app.put("/apps", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<Partial<Record<keyof CompanyApps, unknown>>>(c);
    const before = await run(c, (s) => getCompanyApps(s, startApp));
    const after = await run(c, (s) => setCompanyApps(s, input, startApp));
    // Switching an app closes or opens its routes for everyone in the business: worth a line in the log.
    const changed = (Object.keys(after) as (keyof CompanyApps)[]).filter((n) => after[n] !== before[n]);
    if (changed.length) await log(c, "apps.changed", Object.fromEntries(changed.map((n) => [n, after[n]])));
    return c.json(said(after));
  });
}
