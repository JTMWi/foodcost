import type { Hono } from "hono";
import { countOverrides, getTextOverrides, setTextOverride } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The words a business changed on the screens (ADR 0036). Every member reads them, because every app applies them when it opens;
 * owners and admins (`settings write`) change one text at a time. The path is shared by every app and app only.
 */
export function textRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body, log } = k;
  app.get("/texts", async (c) => c.json({ overrides: await run(c, (s) => getTextOverrides(s)) }));
  app.put("/texts", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ part?: unknown; language?: unknown; key?: unknown; text?: unknown }>(c);
    const overrides = await run(c, (s) => setTextOverride(s, input));
    await log(c, "texts.changed", { part: String(input.part), language: String(input.language), count: countOverrides(overrides) });
    return c.json({ overrides });
  });
}
