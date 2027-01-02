import type { Hono } from "hono";
import { getCompanyApps, type StartApp } from "@foodcost/auth";
import { kitchenHome } from "@foodcost/stock";
import { quotesHome } from "@foodcost/quotes";
import { temperaturesHome } from "@foodcost/foodsafety";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The kitchen's part of Home (plan "Home tab dashboard", phase 4): counts of what runs low, what waits for delivery and what was sold
 * by hand today, and for who reads the supplier report how many suppliers raised a price in the last 30 days. Each part comes with the switch that opens the screen behind it; no price or total is ever in the answer (ADR 0013).
 * Shift planning's own Home never asks for this (ADR 0017).
 */
export function homeRoutes(app: Hono<Env>, k: Kit, startApp: StartApp = "kitchen") {
  const { allowed, run } = k;
  app.get("/home", async (c) => {
    // With stock switched off (ADR 0034) nothing runs low and no supplier order waits: only what was sold and the suppliers' prices are left.
    const apps = await run(c, (s) => getCompanyApps(s, startApp));
    const stockOn = apps.stock;
    const reads = stockOn && allowed(c, "stock", "read");
    const may = { stock: reads, orders: reads, sold: allowed(c, "order", "read") };
    // Who reads the supplier report (never a cook) also gets "N suppliers raised prices".
    const suppliers = allowed(c, "report", "read") && allowed(c, "price", "read") && allowed(c, "cost", "read");
    // Quotes (ADR 0038): counts for who may read them, while the part is on.
    const quotesOn = apps.quotes && allowed(c, "quote", "read");
    // Temperatures (ADR 0051): how many checks are due and how many issues are open, for whoever may see them, while the part is on.
    const temperaturesOn = stockOn && apps.foodsafety && allowed(c, "foodsafety", "read");
    if (!may.stock && !may.sold && !suppliers && !quotesOn && !temperaturesOn) return c.json({ kitchen: null });
    // The phone says how many hours the day has had, so "today" is the person's own day.
    const hours = Math.min(Math.max(Math.ceil(Number(c.req.query("hours")) || 12), 1), 24);
    const kitchen = await run(c, (s) => kitchenHome(s, { ...may, suppliers, hours }));
    // "Today" is the person's own day when the phone says it; anything else is the server's.
    const asked = c.req.query("today") ?? "";
    const today = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : new Date().toISOString().slice(0, 10);
    const quotes = quotesOn ? await run(c, (s) => quotesHome(s, today)) : null;
    const temperatures = temperaturesOn ? await run(c, (s) => temperaturesHome(s)) : null;
    // "Sold" and "suppliers" are empty both when there is nothing and when the person may not see them, so say which they may arrange on Home.
    return c.json({
      kitchen: {
        ...kitchen,
        ...(quotesOn ? { quotes } : {}),
        ...(temperaturesOn ? { temperatures } : {}),
        may: { sold: may.sold, suppliers, ...(quotesOn ? { quotes: true } : {}), ...(temperaturesOn ? { temperatures: true } : {}) },
      },
    });
  });
}
