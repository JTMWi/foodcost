import type { Hono } from "hono";
import { withCompany, type Db } from "@foodcost/db";
import { menuForDisplay } from "@foodcost/kitchen";
import type { SalesChannel } from "@foodcost/db";
import type { ScreenKit, Vars } from "./screen-routes.ts";

/**
 * The menu display's one route (ADR 0029). It lives apart from the other screen routes because it reads food costing, which
 * shift planning may not import. The answer is `menuForDisplay`: customer fields only. The screen sends the version it holds
 * and hears "unchanged" (304) while nothing a guest sees has moved.
 */
export function screenMenuRoutes(db: Db) {
  return (app: Hono<Vars>, kit: ScreenKit) => {
    app.get("/menu", kit.need("menu"), async (c) => {
      const d = c.get("screen");
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ error: "Food costing is switched off, so there is no menu to show." }, 403);
      const o = d.config as { channel?: SalesChannel; categories?: string[] };
      const co = await db.kysely
        .selectFrom("companies")
        .select(["prices_include_tax", "currency"])
        .where("id", "=", d.companyId)
        .executeTakeFirstOrThrow();
      const includeTax = co.prices_include_tax === 1;
      const menu = await withCompany(db, d.companyId, (s) =>
        menuForDisplay(s, { channel: o.channel ?? "dine_in", categories: o.categories ?? [], pricesIncludeTax: includeTax }),
      );
      c.header("ETag", `"${menu.version}"`);
      c.header("Cache-Control", "no-cache");
      if (c.req.header("if-none-match") === `"${menu.version}"`) return c.body(null, 304);
      return c.json({ ...menu, currency: co.currency });
    });
  };
}
