import type { Context, Hono, Next } from "hono";
import { getCompanyApps, setCompanyApps, type CompanyApps, type StartApp } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Which apps a business uses (ADR 0009, 0017), and the gate that goes with it: a route that belongs to an app
 * that is switched off answers 403, so an install that only plans shifts gives out no recipe, price or stock,
 * whatever the screens show. What every app shares (account, team, sites, backups, history, options) is always open.
 */
const SHARED =
  /^\/(apps|options|team|roles|confirm-password|security-log|api-tokens|history|backups|sites|screens|server-settings|backoffice|home-layout|language|push)(\/|$)/;
const SHIFTS =
  /^\/(people|positions|roster|shifts|shift-requests|availability|time-off|my|dimona|clock|mail|swaps|announcements|absences|timesheets|attendance|hours-export)(\/|$)/;
/** The tasks add-on (ADR 0022): needs shift planning too, which a path of its own already asks for. */
const TASKS = /^\/(tasks|my\/tasks)(\/|$)/;

/** The app a path belongs to; null for what every app shares. Anything not named is food costing. */
export function appOfPath(path: string): keyof CompanyApps | null {
  const p = path.replace(/^\/api\/(kitchen|v1)(?=\/|$)/, "");
  return SHARED.test(p) ? null : TASKS.test(p) ? "tasks" : SHIFTS.test(p) ? "shifts" : "kitchen";
}

const OFF: Record<keyof CompanyApps, string> = {
  kitchen: "Food costing is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  inventory: "The Stock app is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  shifts: "Shift planning is switched off for this business. An owner or admin can switch it on in the back office, Apps.",
  tasks: "Tasks are switched off for this business. An owner or admin can switch them on in the back office, Apps.",
  // No path belongs to it (hiding the Dimona list closes nothing); the line keeps the list of apps whole.
  dimona: "The Dimona list is hidden for this business. An owner or admin can show it again in the back office, Apps.",
};

export function appRoutes(app: Hono<Env>, k: Kit, startApp: StartApp) {
  const { allowed, refuse, run, body, log } = k;

  app.use(async (c: Context<Env>, next: Next) => {
    const needs = appOfPath(c.req.path);
    if (needs && !(await run(c, (s) => getCompanyApps(s, startApp)))[needs]) return c.json({ error: OFF[needs], appOff: needs }, 403);
    await next();
  });

  // Everyone in the business may read it: the screens show only the apps that are on.
  app.get("/apps", async (c) => c.json(await run(c, (s) => getCompanyApps(s, startApp))));
  app.put("/apps", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<Partial<Record<keyof CompanyApps, unknown>>>(c);
    const before = await run(c, (s) => getCompanyApps(s, startApp));
    const after = await run(c, (s) => setCompanyApps(s, input, startApp));
    // Switching an app closes or opens its routes for everyone in the business: worth a line in the log.
    const changed = (Object.keys(after) as (keyof CompanyApps)[]).filter((n) => after[n] !== before[n]);
    if (changed.length) await log(c, "apps.changed", Object.fromEntries(changed.map((n) => [n, after[n]])));
    return c.json(after);
  });
}
