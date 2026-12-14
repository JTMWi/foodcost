import type { Hono } from "hono";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { stationsShown } from "@foodcost/auth";
import { listStations, stationOfDishes } from "@foodcost/kitchen";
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
      const answer = await withCompany(db, d.companyId, async (s) => {
        const list = await orderHistory(s, { siteId: d.siteId, hours: 12 });
        // A screen set to some stations shows their dishes, and every dish that has no station here: nothing is ever shown nowhere.
        const live = await listStations(s, d.siteId);
        const mine = stationsShown(d.mode, d.config).filter((id) => live.some((x) => x.id === id));
        if (!mine.length) return { list, stations: [] as string[] };
        const of = await stationOfDishes(s, d.siteId);
        const here = (dish: string | null) => {
          const station = dish ? of.get(dish) : undefined;
          return !station || mine.includes(station);
        };
        return { list: list.filter((e) => here(e.menuItemId)), stations: live.filter((x) => mine.includes(x.id)).map((x) => x.name) };
      });
      return c.json({ orders: answer.list.map(({ userId: _who, ...e }) => e), stations: answer.stations });
    });
    // The stations a prep display can be asked to help: names only.
    app.get("/prep/stations", kit.need("prep"), async (c) => {
      const d = c.get("screen");
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ stations: [] });
      const stations = await withCompany(db, d.companyId, (s) => listStations(s, d.siteId));
      return c.json({ stations: stations.map((x) => ({ id: x.id, name: x.name })) });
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
