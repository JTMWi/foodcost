import type { Hono } from "hono";
import { memberNames } from "@foodcost/auth";
import {
  allergenReport,
  comparisonTable,
  groupComparison,
  getAllergenDisplay,
  getMenuSettings,
  listIngredients,
  menuReport,
  recipeReport,
  supplierPriceReport,
  supplierPricesTable,
  toCsv,
} from "@foodcost/kitchen";
import { spendByIngredient, supplierPrices } from "@foodcost/importer";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/** Cost reports (JSON or CSV). */
export function reportRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, run, company } = k;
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
      co
        ? menuReport(s, { pricesIncludeTax: co.pricesIncludeTax, settings: await getMenuSettings(s, co.country) })
        : recipeReport(s, { cookbook: c.req.query("cookbook") || undefined }),
    );
    if (c.req.query("format") !== "csv") return c.json(report);
    const day = new Date().toISOString().slice(0, 10);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="${of === "menu" ? "menu" : "recipe"}-costs-${day}.csv"`);
    return c.body(toCsv(report, c.req.query("sep") === "semicolon"));
  });
  /**
   * The allergen file (ADR 0028): every ingredient with its status, who checked and when. For people who read reports, and
   * only while the allergen display is on. JSON or CSV like the cost reports; cooks read the same on screen, not as a report.
   */
  app.get("/reports/allergens", async (c) => {
    if (!allowed(c, "report", "read") || !allowed(c, "recipe", "read")) return refuse(c);
    const list = await run(c, async (s) => ((await getAllergenDisplay(s)) ? listIngredients(s, { withPrices: false }) : null));
    if (!list) return c.json({ error: "The allergen display is switched off. Turn it on in the back office, Business options." }, 404);
    const ids = [...new Set(list.flatMap((i) => [i.allergenCheck?.byUserId, i.proposal?.byUserId].filter((x): x is string => !!x)))];
    const report = allergenReport(list, await memberNames(db, c.get("member").companyId, ids));
    if (c.req.query("format") !== "csv") return c.json(report);
    const day = new Date().toISOString().slice(0, 10);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="allergens-${day}.csv"`);
    return c.body(toCsv(report, c.req.query("sep") === "semicolon"));
  });
  /**
   * How much each supplier's prices moved in a period (?period=30|90|365|year), read from the price history. For people who
   * read reports and see prices; never for cooks. JSON or CSV like the other reports.
   */
  app.get("/reports/suppliers/prices", async (c) => {
    if (!allowed(c, "report", "read") || !allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    const report = await run(c, (s) => supplierPriceReport(s, c.req.query("period") ?? "30"));
    return csvOr(c, report, supplierPricesTable(report), "supplier-prices");
  });
  /**
   * The same product at two or more suppliers: interchangeable ingredients of a group from the price list (`groups`), and what
   * each supplier last charged for one ingredient on the invoices (`data`, as `GET /invoices/suppliers` gives it; `?all=1` also
   * lists ingredients one supplier priced). For people who read reports and see prices, and for whoever imports invoices.
   */
  app.get("/reports/suppliers/compare", async (c) => {
    const reads = allowed(c, "report", "read") && allowed(c, "price", "read") && allowed(c, "cost", "read");
    if (!reads && !(allowed(c, "price", "write") && allowed(c, "cost", "read"))) return refuse(c);
    const answer = await run(c, async (s) => ({
      groups: await groupComparison(s, { spendByIngredient: await spendByIngredient(s) }),
      ...(await supplierPrices(s, { all: c.req.query("all") === "1" })),
    }));
    return csvOr(c, answer, comparisonTable(answer.groups, answer.data), "supplier-comparison");
  });
}
