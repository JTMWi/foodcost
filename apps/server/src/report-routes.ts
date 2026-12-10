import type { Hono } from "hono";
import { getMenuSettings, menuReport, recipeReport, toCsv } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/** Cost reports (JSON or CSV). */
export function reportRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, company } = k;
  // Cost reports, as JSON or as a CSV download (?format=csv, &sep=semicolon for a decimal comma).
  app.get("/reports/costs", async (c) => {
    const of = c.req.query("of") === "menu" ? "menu" : "recipes";
    if (
      !allowed(c, "cost", "read") ||
      (of === "menu" ? !allowed(c, "menu", "read") || !allowed(c, "price", "read") : !allowed(c, "recipe", "read"))
    )
      return refuse(c);
    const co = of === "menu" ? await company(c) : null;
    const report = await run(c, async (s) =>
      co ? menuReport(s, { pricesIncludeTax: co.pricesIncludeTax, settings: await getMenuSettings(s, co.country) }) : recipeReport(s),
    );
    if (c.req.query("format") !== "csv") return c.json(report);
    const day = new Date().toISOString().slice(0, 10);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${of === "menu" ? "menu" : "recipe"}-costs-${day}.csv"`);
    return c.body(toCsv(report, c.req.query("sep") === "semicolon"));
  });
}
