import type { Hono } from "hono";
import { addSite, listSites, updateSite, type SiteInput } from "@foodcost/staff";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The places of the business: name, time zone, establishment number, opening hours. Everyone in the business
 * may read them (stock and rosters are per site); owners and admins change them.
 */
export function siteRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  app.get("/sites", async (c) => c.json(await run(c, (s) => listSites(s, { archived: c.req.query("archived") === "1" }))));
  app.post("/sites", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<SiteInput>(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => addSite(s, ctx, input)), 201);
  });
  app.patch("/sites/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<SiteInput>(c);
    const ctx = changeContext(c);
    return c.json(await run(c, (s) => updateSite(s, ctx, c.req.param("id"), input)));
  });
}
