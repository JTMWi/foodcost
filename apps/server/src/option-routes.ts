import type { Hono } from "hono";
import { getOptions, setOptions } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * What a business chooses for itself instead of the server's .env: how long its saves are kept and its time
 * zone. Anyone in the business may read them; owners and admins change them.
 */
export function optionRoutes(app: Hono<Env>, k: Kit, defaults: { historyKeepMonths: number }) {
  const { allowed, refuse, changeContext, run, body, log } = k;
  app.get("/options", async (c) => c.json(await run(c, (s) => getOptions(s, defaults))));
  app.put("/options", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ historyKeepMonths?: unknown; timeZone?: unknown }>(c);
    const ctx = changeContext(c);
    const before = await run(c, (s) => getOptions(s, defaults));
    const after = await run(c, (s) => setOptions(s, ctx, input, defaults));
    // Keeping saves for a shorter time removes the older ones for good at the next hourly clean-up: worth a line in the log.
    if (after.historyKeepMonths !== before.historyKeepMonths)
      await log(c, "options.history_keep", { from: before.historyKeepMonths, to: after.historyKeepMonths });
    return c.json(after);
  });
}
