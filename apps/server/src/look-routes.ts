import type { Hono } from "hono";
import { cleanLook, getLook, setLook } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The look of the business (ADR 0047): one for everyone in it, read by every app with `/api/me` and set in the back office
 * under Management, Look (`settings write`). Reading is shared by every app (`SHARED` in `app-routes.ts`) and stays in the app
 * (`APP_ONLY`); changing it is behind the back office door. The look is settings only: `cleanLook` refuses a colour pair that
 * cannot be read and anything not on its lists, so what is saved has passed the check.
 */
export function lookRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log } = k;
  app.get("/look", async (c) => c.json({ look: await run(c, getLook) }));
  app.put("/look", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const look = cleanLook(await body<unknown>(c));
    await run(c, (s) => setLook(s, look));
    await log(c, "look.changed", { theme: look.theme });
    return c.json({ look });
  });
  /** Back to the standard look. */
  app.delete("/look", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    await run(c, (s) => setLook(s, null));
    await log(c, "look.changed", { theme: null });
    return c.json({ look: null });
  });
}
