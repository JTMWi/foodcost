import type { Hono } from "hono";
import {
  TEMPLATE_KINDS,
  cleanTemplate,
  getCompanyApps,
  getTemplate,
  listSavedTemplates,
  removeSavedTemplate,
  saveSavedTemplate,
  setTemplate,
  type StartApp,
  type TemplateKind,
} from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { partOff } from "./app-routes.ts";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The template a kind of screen follows (plan "Framework for making templates", second step): like the look, one per business
 * and kind, read by every app in the app only (`SHARED` in `app-routes.ts`, `APP_ONLY`) and changed behind the back office door
 * with `settings write`. `cleanTemplate` refuses anything not on its lists, so what is saved has passed the check.
 * `/templates` is the library: templates kept under a name, from which the live one is chosen by sending it to `PUT /template`.
 * The library and a live template of the business's own belong to the part `templates` (ADR 0050, fifth step: the editor behind a
 * licence code); reading the live template and going back to the standard arrangement are free, so a business whose licence ended
 * keeps what it made and can always undo it.
 */
export function templateRoutes(app: Hono<Env>, k: Kit, startApp: StartApp = "kitchen") {
  const { allowed, refuse, run, body, log } = k;
  const kindOf = (v: string | undefined): TemplateKind => {
    if (v && (TEMPLATE_KINDS as readonly string[]).includes(v)) return v as TemplateKind;
    throw new InputError("Say which kind of screen (?kind=).", "kind");
  };
  app.get("/template", async (c) => {
    const kind = kindOf(c.req.query("kind"));
    return c.json({ template: await run(c, (s) => getTemplate(s, kind)) });
  });
  app.put("/template", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    if (!(await run(c, (s) => getCompanyApps(s, startApp))).templates) return partOff(c, "templates");
    const template = cleanTemplate(await body<unknown>(c));
    await run(c, (s) => setTemplate(s, template.kind, template));
    await log(c, "template.changed", { kind: template.kind });
    return c.json({ template });
  });
  /** Back to the standard arrangement for that kind. */
  app.delete("/template", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const kind = kindOf(c.req.query("kind"));
    await run(c, (s) => setTemplate(s, kind, null));
    await log(c, "template.changed", { kind, standard: true });
    return c.json({ template: null });
  });

  app.get("/templates", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json({ templates: await run(c, listSavedTemplates) });
  });
  app.post("/templates", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const sent = await body<{ name?: unknown }>(c);
    const saved = await run(c, (s) => saveSavedTemplate(s, { name: sent.name, template: sent }));
    return c.json({ template: saved }, 201);
  });
  app.put("/templates/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const sent = await body<{ name?: unknown }>(c);
    const saved = await run(c, (s) => saveSavedTemplate(s, { id: c.req.param("id"), name: sent.name, template: sent }));
    return c.json({ template: saved });
  });
  app.delete("/templates/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    await run(c, (s) => removeSavedTemplate(s, c.req.param("id")));
    return c.json({ ok: true });
  });
}
