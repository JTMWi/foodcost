import type { Hono } from "hono";
import { guestOrderByCode, listGuestOrders, listPages, replaceCode, setPage } from "@foodcost/online";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Guest ordering, the staff side (ADR 0042): each site's page address and switch, and the orders guests sent. Switching a page or making a
 * new address needs `settings write`; reading the list of orders needs `order read`. The address is `/api/order/<company>.<code>`.
 */
export function onlineRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  const withPath = <T extends { code: string }>(companyId: string, p: T) => ({ ...p, path: `/api/order/${companyId}.${p.code}` });

  app.get("/online/pages", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const companyId = c.get("member").companyId;
    return c.json((await run(c, (s) => listPages(s))).map((p) => withPath(companyId, p)));
  });
  app.put("/online/pages/:siteId", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ enabled?: unknown; leadMinutes?: unknown }>(c);
    const page = await run(c, (s) => setPage(s, c.req.param("siteId"), input));
    return c.json(withPath(c.get("member").companyId, page));
  });
  app.post("/online/pages/:siteId/replace", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const page = await run(c, (s) => replaceCode(s, c.req.param("siteId")));
    return c.json(withPath(c.get("member").companyId, page));
  });
  app.get("/online/orders", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json(await run(c, (s) => listGuestOrders(s, siteId)));
  });
  app.get("/online/orders/:code", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const found = await run(c, (s) => guestOrderByCode(s, c.req.param("code")));
    return found ? c.json(found) : c.json({ error: "No such order." }, 404);
  });
}
