import type { Context, Hono } from "hono";
import {
  getAlertPercent,
  menuCostTrend,
  priceAlerts,
  priceChanges,
  priceHistory,
  recipeCostTrend,
  setAlertPercent,
} from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/** Price history, price alerts and cost trends. */
export function trendRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  // Price history and cost trends: never for cooks (price read / cost read).
  const days = (c: Context<Env>, fallback: number) => (c.req.query("days") ? Number(c.req.query("days")) : fallback);
  app.get("/ingredients/:id/price-history", async (c) => {
    if (!allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => priceHistory(s, c.req.param("id"))));
  });
  app.get("/price-changes", async (c) => {
    if (!allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    const min = c.req.query("minPercent");
    return c.json(await run(c, (s) => priceChanges(s, { days: days(c, 30), minPercent: min ? Number(min) : null })));
  });
  app.get("/price-alerts", async (c) => {
    if (!allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    return c.json({ ...(await run(c, (s) => priceAlerts(s))), editable: allowed(c, "settings", "write") });
  });
  app.put("/price-alerts/threshold", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ percent: number }>(c);
    return c.json({ thresholdPercent: await run(c, (s) => setAlertPercent(s, input.percent)) });
  });
  app.get("/price-alerts/threshold", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json({ thresholdPercent: await run(c, getAlertPercent) });
  });
  app.get("/recipes/:id/cost-trend", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => recipeCostTrend(s, c.req.param("id"), { days: days(c, 180) })));
  });
  app.get("/menu/:id/cost-trend", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => menuCostTrend(s, c.req.param("id"), { days: days(c, 180) })));
  });
}
