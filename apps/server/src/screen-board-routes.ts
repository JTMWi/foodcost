import type { Hono } from "hono";
import { withCompany, type Db } from "@foodcost/db";
import { boardOrders } from "@foodcost/stock";
import type { ScreenKit, Vars } from "./screen-routes.ts";

/**
 * The wait time screen (mode `board`, John 1 Jan 2027): the orders put on it at the screen's site, each as a number or a first name and a
 * state (received, being prepared, ready for pickup). Nothing else leaves: no dish, price, table, note or time of booking. It is added
 * to the screen routes from outside (`extras`) because it needs food costing's orders, like the menu and the orders page.
 */
export function screenBoardRoutes(db: Db) {
  return (app: Hono<Vars>, kit: ScreenKit) => {
    app.get("/board", kit.need("board"), async (c) => {
      const d = c.get("screen");
      const now = kit.now();
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ orders: [], now });
      const readyMinutes = typeof d.config.readyMinutes === "number" ? d.config.readyMinutes : undefined;
      const showNames = d.config.showNames !== false;
      const orders = await withCompany(db, d.companyId, (s) => boardOrders(s, { siteId: d.siteId, readyMinutes, now }));
      return c.json({
        orders: orders.map((o) => ({
          id: o.id,
          number: o.number,
          name: showNames ? o.name : null,
          state: o.state,
          since: o.since,
          extraMinutes: o.extraMinutes,
        })),
        now,
      });
    });
  };
}
