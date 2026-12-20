import type { Hono } from "hono";
import { getProgram, setProgram } from "@foodcost/loyalty";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The guest loyalty card (ADR 0039, phase 1): the rules of the program. Guests' own data has no route yet: the guest page, the scan at the
 * counter and the till come in later phases. Rewards name a dish by its id only; the dish list is read from the menu where it is needed.
 * This file and the files of the later phases are the only ones that may import `@foodcost/loyalty` (`loyalty-purpose.test.ts`).
 */
export function loyaltyRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;

  app.get("/loyalty/program", async (c) => {
    if (!allowed(c, "loyalty", "read")) return refuse(c);
    return c.json(await run(c, (s) => getProgram(s)));
  });
  app.put("/loyalty/program", async (c) => {
    if (!allowed(c, "loyalty", "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => setProgram(s, input)));
  });
}
