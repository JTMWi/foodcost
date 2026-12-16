import type { Context, Hono } from "hono";
import { importWageJournal } from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Wages in the books (ADR 0035, phase 6): the social secretariat's accounting file (CSV, sent as the raw body) becomes one draft entry
 * in the miscellaneous journal, which a person posts from the entries list. No pay engine (A10): Foodcost works out no wage.
 */
export function wageRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, log } = k;
  app.post("/books/wages/import", async (c: Context<Env>) => {
    if (!allowed(c, "books", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const done = await run(c, (s) =>
      importWageJournal(
        s,
        { bytes },
        { date: c.req.query("date"), description: c.req.query("description") },
        { userId: c.get("member").userId },
      ),
    );
    await log(c, "books.wages_imported", { lines: done.lines.length, date: done.date });
    return c.json(done, 201);
  });
}
