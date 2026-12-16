import type { Context, Hono } from "hono";
import { monthlyFigures, tillAgainstBooks } from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Figures across the parts (ADR 0035, phase 8). `/books/figures` reads the books alone; `/books/figures/till` also reads what the till
 * closed and so needs the till on (`appsOfPath` names both). Both only read.
 */
export function figuresRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run } = k;
  app.get("/books/figures", async (c: Context<Env>) => {
    if (!allowed(c, "books", "read")) return refuse(c);
    const yearId = c.req.query("yearId") ?? "";
    return c.json(await run(c, (s) => monthlyFigures(s, yearId)));
  });
  app.get("/books/figures/till", async (c: Context<Env>) => {
    if (!allowed(c, "books", "read")) return refuse(c);
    const yearId = c.req.query("yearId") ?? "";
    return c.json(await run(c, (s) => tillAgainstBooks(s, yearId)));
  });
}
