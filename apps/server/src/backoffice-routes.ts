import type { Context, Hono, Next } from "hono";
import { entrantsWithoutTwoStep, getBackOfficeTwoStep, hasTwoStep, setBackOfficeTwoStep } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * What only the back office uses (ADR 0029): closed for someone without two-step sign-in while the business asks
 * for it. The phone app keeps what it reads (`GET /options`, `GET /apps`, `GET /backups/health`), and the way to
 * turn two-step sign-in on is the sign-in service's own, so nobody is locked out of setting it up.
 */
const BACK_OFFICE =
  /^\/(backoffice|team|roles|screens|stations|tills|books|menus|menu-schedules|menu-logo|look\/kinds|looks|templates|security-log|server-settings|clock\/rules|clock\/my-address|push\/settings|partners)(\/|$)/;
const BACK_OFFICE_WRITES = /^\/(options|apps|look|template)(\/|$)/;

export function behindTheDoor(method: string, path: string): boolean {
  const p = path.replace(/^\/api\/(kitchen|v1)(?=\/|$)/, "");
  if (BACK_OFFICE.test(p)) return true;
  if (/^\/backups(\/|$)/.test(p)) return !/^\/backups\/health$/.test(p);
  return BACK_OFFICE_WRITES.test(p) && method !== "GET" && method !== "HEAD";
}

const NEEDED =
  "This business asks for two-step sign-in to enter the back office. Turn it on under Two-step sign-in, on the last tab of the app, then come back.";

/** The door of the back office, and the business's choice to ask for two-step sign-in there. */
export function backofficeRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, run, body, log, passwordAgain } = k;

  app.use(async (c: Context<Env>, next: Next) => {
    if (!behindTheDoor(c.req.method, c.req.path)) return next();
    const m = c.get("member");
    // Asked only of people who could enter: everyone else gets the route's own refusal.
    if (!allowed(c, "backoffice", "enter") || !(await run(c, getBackOfficeTwoStep)) || (await hasTwoStep(db, m.userId))) return next();
    await log(c, "backoffice.refused", { method: c.req.method, path: c.req.path, reason: "no two-step sign-in" });
    return c.json({ error: NEEDED, twoStepNeeded: true }, 403);
  });

  /**
   * The door (ADR 0029). The page at /admin/ is public like every page; this answer is what lets it open.
   * Entering only opens the door: every screen's own routes ask their own permission.
   */
  app.get("/backoffice", (c) => (allowed(c, "backoffice", "enter") ? c.json({ ok: true }) : refuse(c)));

  /** The choice, whether the asker has two-step sign-in, and who could no longer enter. Owners and admins. */
  app.get("/backoffice/two-step", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const m = c.get("member");
    const without = await entrantsWithoutTwoStep(db, m.companyId);
    return c.json({
      twoStep: await run(c, getBackOfficeTwoStep),
      mine: !without.some((p) => p.userId === m.userId),
      without: without.map((p) => p.name),
    });
  });
  app.put("/backoffice/two-step", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<{ twoStep?: unknown }>(c);
    // Whoever switches it on must be able to enter afterwards, or nobody may be left to switch it off.
    if (input.twoStep === true && !(await hasTwoStep(db, c.get("member").userId)))
      return c.json({ error: "Turn on two-step sign-in for yourself first, so you can still enter afterwards.", field: "twoStep" }, 400);
    const before = await run(c, getBackOfficeTwoStep);
    const twoStep = await run(c, (s) => setBackOfficeTwoStep(s, input.twoStep));
    if (twoStep !== before) await log(c, "backoffice.two_step", { on: twoStep });
    return c.json({ twoStep });
  });
}
