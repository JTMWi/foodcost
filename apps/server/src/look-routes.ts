import type { Hono } from "hono";
import { cleanLook, getLook, listSavedLooks, removeSavedLook, saveSavedLook, setLook } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The look of the business (ADR 0047): one for everyone in it, read by every app with `/api/me` and set in the back office
 * under Management, Look (`settings write`). Reading is shared by every app (`SHARED` in `app-routes.ts`) and stays in the app
 * (`APP_ONLY`); changing it is behind the back office door. The look is settings only: `cleanLook` refuses a colour pair that
 * cannot be read and anything not on its lists, so what is saved has passed the check.
 *
 * `/looks` is the business's library: looks kept under a name (`saveSavedLook`), from which the live one is chosen on the
 * page by sending it to `PUT /look`. All of it is `settings write` and behind the door too; nothing there changes what anyone sees.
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

  app.get("/looks", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json({ looks: await run(c, listSavedLooks) });
  });
  app.post("/looks", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const sent = await body<{ name?: unknown }>(c);
    const saved = await run(c, (s) => saveSavedLook(s, { name: sent.name, look: sent }));
    return c.json({ look: saved }, 201);
  });
  app.put("/looks/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const sent = await body<{ name?: unknown }>(c);
    const saved = await run(c, (s) => saveSavedLook(s, { id: c.req.param("id"), name: sent.name, look: sent }));
    return c.json({ look: saved });
  });
  app.delete("/looks/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    await run(c, (s) => removeSavedLook(s, c.req.param("id")));
    return c.json({ ok: true });
  });
}
