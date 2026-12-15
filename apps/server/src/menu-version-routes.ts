import type { Hono } from "hono";
import { draftMenuVersion, getMenuVersion, listMenuVersions, publishMenuVersion } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Numbered menu versions (ADR 0011): the menu of a site as a till imports it. Whoever may change the menu may publish and read
 * them; a version carries selling prices and never a cost. A published version is never changed: there is no route that could.
 */
export function menuVersionRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, run, body } = k;
  // Read before the company transaction: SQLite has one connection.
  const facts = async (companyId: string) => {
    const co = await db.kysely
      .selectFrom("companies")
      .select(["country", "currency", "prices_include_tax"])
      .where("id", "=", companyId)
      .executeTakeFirstOrThrow();
    return { country: co.country, currency: co.currency, pricesIncludeTax: co.prices_include_tax === 1 };
  };

  // The versions a site has, and what publishing now would leave out.
  app.get("/menu-versions", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    const co = await facts(c.get("member").companyId);
    return c.json(
      await run(c, async (s) => {
        const draft = await draftMenuVersion(s, siteId, co);
        return { versions: await listMenuVersions(s, siteId), ready: draft.body.products.length, leftOut: draft.leftOut };
      }),
    );
  });
  app.post("/menu-versions", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown }>(c);
    const co = await facts(c.get("member").companyId);
    const out = await run(c, (s) =>
      publishMenuVersion(s, typeof input.siteId === "string" ? input.siteId : "", { ...co, userId: c.get("member").userId }),
    );
    return c.json(out, out.isNew ? 201 : 200);
  });
  // One version exactly as a till receives it; "latest" is the newest.
  app.get("/menu-versions/:number", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const raw = c.req.param("number");
    const number = raw === "latest" ? "latest" : /^\d{1,9}$/.test(raw) ? Number(raw) : null;
    const found = number === null ? null : await run(c, (s) => getMenuVersion(s, c.req.query("siteId") ?? "", number));
    if (!found) return c.json({ error: "This site has no such menu version." }, 404);
    return c.json({ ...found.info, menu: JSON.parse(found.snapshot) as unknown });
  });
}
