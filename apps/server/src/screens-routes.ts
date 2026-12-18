import type { Hono } from "hono";
import {
  claimPairing,
  listScreens,
  pairOnto,
  revokeDevice,
  setPrepOrders,
  setScreenSpot,
  updateScreen,
  type ScreenMode,
} from "@foodcost/auth";
import { InputError, withCompany } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";
import { endOfDay, helpedStation } from "./screen-prep-routes.ts";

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
  // A screen a restored backup brought back is listed without a pairing: the code of the screen in front of you pairs it again.
  app.post("/screens/:id/pair", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ code?: unknown }>(c);
    if (typeof input.code !== "string") throw new InputError("Type the code the screen shows.", "code");
    await pairOnto(db, c.get("member").companyId, c.req.param("id"), input.code);
    await log(c, "screen.paired", { id: c.req.param("id"), again: 1 });
    return c.json({ ok: true });
  });
  app.patch("/screens/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ name?: unknown; mode?: unknown; config?: unknown }>(c);
    const done = await updateScreen(db, c.get("member").companyId, c.req.param("id"), input);
    if (!done) return c.json({ error: "That screen isn't paired any more." }, 404);
    await log(c, "screen.changed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
  // Where a screen hangs on the kitchen plan (ADR 0037, kitchen plan): `x` and `y` in thousandths of the room, or both null to take it off.
  app.put("/screens/:id/spot", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ x?: unknown; y?: unknown }>(c);
    const done = await setScreenSpot(db, c.get("member").companyId, c.req.param("id"), input.x == null && input.y == null ? null : input);
    if (!done) return c.json({ error: "That screen isn't paired any more." }, 404);
    await log(c, "screen.changed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
  // A prep display helps with orders for the rest of the day, or stops: the same switch as the button on the screen itself.
  app.post("/screens/:id/orders", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ on?: unknown; stationId?: unknown }>(c);
    if (typeof input.on !== "boolean") throw new InputError("Say whether the screen receives orders.", "on");
    const companyId = c.get("member").companyId;
    const screen = (await listScreens(db, companyId)).find((r) => r.id === c.req.param("id"));
    if (!screen) return c.json({ error: "That screen isn't paired any more." }, 404);
    if (screen.mode !== "prep") throw new InputError("Only a prep display can be switched to receive orders.");
    const set = input.on
      ? await withCompany(db, companyId, async (s) => ({
          until: await endOfDay(s, screen.siteId, Date.now()),
          station: await helpedStation(s, screen.siteId, input.stationId),
        }))
      : { until: null, station: null };
    const until = set.until;
    await setPrepOrders(db, companyId, screen.id, until, set.station);
    await log(c, "screen.changed", { id: screen.id, orders: input.on ? "on" : "off" });
    return c.json({ ordersUntil: until, ordersStation: set.station });
  });
  app.delete("/screens/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const companyId = c.get("member").companyId;
    // Only a screen: a till hub is removed on its own page, which asks for the password again.
    if (
      !(await listScreens(db, companyId)).some((r) => r.id === c.req.param("id")) ||
      !(await revokeDevice(db, companyId, c.req.param("id")))
    )
      return c.json({ error: "That screen isn't paired any more." }, 404);
    await log(c, "screen.removed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
}
