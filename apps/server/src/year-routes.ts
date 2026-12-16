import type { Context, Hono } from "hono";
import { closeAndCarry, yearEndCheck } from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/** Year end in the books (ADR 0035, phase 7): what stands in the way, and closing a year with the opening entry of the next. */
export function yearRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, log, passwordAgain } = k;
  app.get("/books/years/:id/end", async (c: Context<Env>) => {
    if (!allowed(c, "books", "read")) return refuse(c);
    const id = c.req.param("id")!;
    return c.json(await run(c, (s) => yearEndCheck(s, id)));
  });
  app.post("/books/years/:id/close-and-carry", async (c: Context<Env>) => {
    if (!allowed(c, "books", "close")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const id = c.req.param("id")!;
    const done = await run(c, (s) => closeAndCarry(s, id, { userId: c.get("member").userId }));
    await log(c, "books.year_closed", { year: id, carried: done.entryId != null });
    return c.json(done);
  });
}
