import type { Hono } from "hono";
import { ordersUntilOf, setPrepOrders } from "@foodcost/auth";
import { InputError, withCompany, type CompanyScope, type Db } from "@foodcost/db";
import { addDays, businessDayOf, momentOf } from "@foodcost/roster";
import type { ScreenKit, Vars } from "./screen-routes.ts";

/**
 * A prep display that helps with orders (ADR 0029, amendment "prep display"). It shows tasks and never orders, until someone taps
 * "Start receiving orders" on it or in the back office. That is a temporary help with a backlog: it lasts until "Stop orders" and
 * never past the end of the site's day, after which the screen is a prep display again by itself. Only shift code is imported; the
 * orders themselves come from the routes food costing adds.
 */

/** The end of the business day a moment belongs to at a site: the next time its day starts (05:00 unless the site says otherwise). */
export async function endOfDay(s: CompanyScope, siteId: string, at: number): Promise<number> {
  const site = await s.selectFrom("sites").select(["time_zone", "business_day_starts_minute"]).where("id", "=", siteId).executeTakeFirst();
  const zone = site?.time_zone ?? "Europe/Brussels";
  const starts = site?.business_day_starts_minute ?? 300;
  return momentOf(addDays(businessDayOf(at, zone, starts), 1), starts, zone);
}

export function prepOrders(app: Hono<Vars>, kit: ScreenKit, opts: { db: Db }) {
  const { db } = opts;
  app.post("/prep/orders", kit.need("prep"), async (c) => {
    const d = c.get("screen");
    const input = (await c.req.json().catch(() => ({}))) as { on?: unknown };
    if (typeof input.on !== "boolean") throw new InputError("Say whether the screen receives orders.", "on");
    if (input.on && !(await kit.appOn(d, "kitchen")))
      return c.json({ error: "There are no orders to receive: food costing is switched off." }, 403);
    // Switching on again while it is on keeps the same end; nothing here can move the end past the day.
    const running = ordersUntilOf(d.config);
    const until = !input.on
      ? null
      : running != null && running > kit.now()
        ? running
        : await withCompany(db, d.companyId, (s) => endOfDay(s, d.siteId, kit.now()));
    await setPrepOrders(db, d.companyId, d.deviceId, until);
    return c.json({ ordersUntil: until });
  });
}
