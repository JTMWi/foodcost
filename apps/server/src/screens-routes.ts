import type { Hono } from "hono";
import { claimPairing, listScreens, revokeDevice, updateScreen, type ScreenMode } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Paired screens, from the back office (ADR 0029): an owner, admin or manager types the code a screen shows, names it, picks the
 * site and what it shows; the screen follows within a minute when this changes. Everyone who may see devices reads the list.
 */
export function screensRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, body, log } = k;
  app.get("/screens", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    return c.json({ screens: await listScreens(db, c.get("member").companyId) });
  });
  app.post("/screens", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ code?: unknown; siteId?: unknown; name?: unknown; mode?: unknown; config?: unknown }>(c);
    if (typeof input.code !== "string" || typeof input.siteId !== "string" || typeof input.name !== "string")
      throw new InputError("Type the code the screen shows, choose its site and give it a name.", "code");
    const made = await claimPairing(db, c.get("member").companyId, {
      code: input.code,
      siteId: input.siteId,
      name: input.name,
      mode: input.mode as ScreenMode,
      config: input.config,
    });
    await log(c, "screen.paired", { screen: input.name, mode: String(input.mode) });
    return c.json({ id: made.deviceId }, 201);
  });
  app.patch("/screens/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown; mode?: unknown; config?: unknown }>(c);
    const done = await updateScreen(db, c.get("member").companyId, c.req.param("id"), input);
    if (!done) return c.json({ error: "That screen isn't paired any more." }, 404);
    await log(c, "screen.changed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
  app.delete("/screens/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    if (!(await revokeDevice(db, c.get("member").companyId, c.req.param("id"))))
      return c.json({ error: "That screen isn't paired any more." }, 404);
    await log(c, "screen.removed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
}
