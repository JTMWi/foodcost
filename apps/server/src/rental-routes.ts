import type { Hono } from "hono";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Equipment rental, the product RentOut (ADR 0044). Phase 0 is only the way in: what the home screen asks for. The assets, the
 * calendar and the bookings come in the next phases and get their routes here. Whoever may read rental sees it; no prices.
 */
export function rentalRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse } = k;
  app.get("/rental/overview", async (c) => {
    if (!allowed(c, "rental", "read")) return refuse(c);
    return c.json({ assets: 0, bookings: 0, handoversToday: 0, returnsToday: 0 });
  });
}
