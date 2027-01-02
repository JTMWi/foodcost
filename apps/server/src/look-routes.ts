import type { Hono } from "hono";
import {
  cleanLook,
  cleanLookKind,
  getKindLooks,
  getLook,
  listSavedLooks,
  removeSavedLook,
  saveSavedLook,
  setLook,
  setLookFor,
} from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The look of the business (ADR 0047): one for everyone in it, read by every app with `/api/me` and set in the back office
 * under Management, Look (`settings write`). Reading is shared by every app (`SHARED` in `app-routes.ts`) and stays in the app
 * (`APP_ONLY`); changing it is behind the back office door. The look is settings only: `cleanLook` refuses a colour pair that
 * cannot be read and anything not on its lists, so what is saved has passed the check.
 *
 * `/looks` is the business's library: looks kept under a name (`saveSavedLook`), from which the live one is chosen on the
 * page by sending it to `PUT /look`. All of it is `settings write` and behind the door too; nothing there changes what anyone sees.
 *
 * A look per kind of screen (amendment of 2 January 2027): `PUT`/`DELETE /look/:kind` give the back office, the staff screens, the
 * kitchen displays or the customer screens a look of their own, or let that kind follow the business's look again; `GET /look/kinds`
 * lists the kinds' own looks for the page. What a kind really gets is resolved by the server (`getLookFor`): `/api/me` answers it as
 * `looks` beside `look`, and a paired screen gets its kind's on `/screen/config`.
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

  app.get("/look/kinds", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json({ kinds: await run(c, getKindLooks) });
  });
  app.put("/look/:kind", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const kind = cleanLookKind(c.req.param("kind"));
    const look = cleanLook(await body<unknown>(c));
    await run(c, (s) => setLookFor(s, kind, look));
    await log(c, "look.changed", { kind, theme: look.theme });
    return c.json({ kind, look });
  });
  /** The kind follows the business's look again. */
  app.delete("/look/:kind", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const kind = cleanLookKind(c.req.param("kind"));
    await run(c, (s) => setLookFor(s, kind, null));
    await log(c, "look.changed", { kind, theme: null });
    return c.json({ kind, look: null });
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
