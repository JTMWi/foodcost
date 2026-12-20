import type { Hono } from "hono";
import { getProgram, listRewards } from "@foodcost/loyalty";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Guest loyalty (ADR 0039, phase 1): what the program is and what it offers, for whoever may read it. The guest's page, the set-up
 * screen and the scan come in phase 2. A guest's name, email or balance is never answered here, and a personal API token reaches
 * nothing of loyalty (`APP_ONLY`).
 */
export function loyaltyRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run } = k;
  app.get("/loyalty/program", async (c) => {
    if (!allowed(c, "loyalty", "read")) return refuse(c);
    return c.json(await run(c, async (s) => ({ program: await getProgram(s), rewards: await listRewards(s) })));
  });
}
