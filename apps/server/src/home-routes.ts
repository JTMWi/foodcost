import type { Hono } from "hono";
import { kitchenHome } from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The kitchen's part of Home (plan "Home tab dashboard", phase 4): counts of what runs low, what waits for delivery and what was sold
 * by hand today. Each part comes with the switch that opens the screen behind it; no price or total is ever in the answer (ADR 0013).
 * Shift planning's own Home never asks for this (ADR 0017).
 */
export function homeRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, run } = k;
  app.get("/home", async (c) => {
    const may = { stock: allowed(c, "stock", "read"), orders: allowed(c, "stock", "read"), sold: allowed(c, "order", "read") };
    if (!may.stock && !may.sold) return c.json({ kitchen: null });
    // The phone says how many hours the day has had, so "today" is the person's own day.
    const hours = Math.min(Math.max(Math.ceil(Number(c.req.query("hours")) || 12), 1), 24);
    return c.json({ kitchen: await run(c, (s) => kitchenHome(s, { ...may, hours })) });
  });
}
