import type { Hono } from "hono";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { orderHistory, sendBack } from "@foodcost/stock";

import type { ScreenKit, Vars } from "./screen-routes.ts";
import { KITCHEN_SCREENS, showsOf } from "./screen-task-routes.ts";

/**
 * The kitchen display's Order History (ADR 0029): the sold entries of today at the screen's site, and "Sent back by a guest" for one of
 * them. Names, amounts and times only (ADR 0013). The mark is booked on the screen's own device (nobody signs in on a wall screen), so
 * the record says which screen did it.
 */
export function screenOrdersRoutes(db: Db) {
  return (app: Hono<Vars>, kit: ScreenKit) => {
    app.get("/orders", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      if (showsOf(d, kit.now()) === "tasks") return c.json({ error: "This screen shows tasks only." }, 403);
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ orders: [] });
      const list = await withCompany(db, d.companyId, (s) => orderHistory(s, { siteId: d.siteId, hours: 12 }));
      return c.json({ orders: list.map(({ userId: _who, ...e }) => e) });
    });
    app.post("/orders/:id/sent-back", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      if (showsOf(d, kit.now()) === "tasks") return c.json({ error: "This screen shows tasks only." }, 403);
      const input = (await c.req.json().catch(() => ({}))) as { qty?: unknown; eventId?: unknown };
      if (input.qty != null && typeof input.qty !== "number") throw new InputError("Say how many came back.", "qty");
      if (input.eventId != null && typeof input.eventId !== "string") throw new InputError("The id is not valid.", "eventId");
      const done = await withCompany(db, d.companyId, (s) =>
        sendBack(s, {
          soldEventId: c.req.param("id") ?? "",
          qty: (input.qty as number | null | undefined) ?? null,
          eventId: (input.eventId as string | null | undefined) ?? null,
          userId: null,
          deviceId: d.deviceId,
        }),
      );
      return c.json({ ok: true, duplicate: done.duplicate }, 201);
    });
  };
}
