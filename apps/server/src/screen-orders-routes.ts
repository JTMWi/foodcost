import type { Hono } from "hono";
import { InputError, withCompany, type CompanyScope, type Db } from "@foodcost/db";
import type { DeviceIdentity } from "@foodcost/auth";
import { stationsShown } from "@foodcost/auth";
import { getCourses, getImage, listStations, setSoldOut, stationOfDishes } from "@foodcost/kitchen";
import {
  acceptOrder,
  addWait,
  correctOrder,
  finishLines,
  boardOrders,
  handOver,
  markOut,
  openOrders,
  releaseOrder,
  upcomingOrders,
  orderHistory,
  sendBack,
  servingOfLine,
} from "@foodcost/stock";

import { tellPartnersOrderReady } from "./partner-feed.ts";
import type { ScreenKit, Vars } from "./screen-routes.ts";
import { KITCHEN_SCREENS, showsOf } from "./screen-task-routes.ts";

/**
 * The kitchen display's Order History (ADR 0029): the sold entries of today at the screen's site, and "Sent back by a guest" for one of
 * them. Names, amounts and times only (ADR 0013). The mark is booked on the screen's own device (nobody signs in on a wall screen), so
 * the record says which screen did it.
 */
export function screenOrdersRoutes(db: Db) {
  /** The stations a screen shows that still exist at its site; none means every dish is its own. */
  const mine = async (s: CompanyScope, d: DeviceIdentity) => {
    const live = await listStations(s, d.siteId);
    return live.filter((x) => stationsShown(d.mode, d.config).includes(x.id));
  };
  return (app: Hono<Vars>, kit: ScreenKit) => {
    /** Closed on a screen that shows tasks only, and where there is no food costing. */
    const closed = async (d: DeviceIdentity): Promise<string | null> =>
      showsOf(d, kit.now()) === "tasks"
        ? "This screen shows tasks only."
        : (await kit.appOn(d, "kitchen"))
          ? null
          : "Food costing is switched off.";

    // The orders this display still has work on: every dish of each, marked own or another station's. Names and times, never a price.
    app.get("/tickets", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      if (showsOf(d, kit.now()) === "tasks") return c.json({ error: "This screen shows tasks only." }, 403);
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ orders: [], stations: [], courses: [], now: kit.now() });
      const answer = await withCompany(db, d.companyId, async (s) => {
        const stations = await mine(s, d);
        const all = await listStations(s, d.siteId);
        return {
          orders: await openOrders(s, { siteId: d.siteId, stations: stations.map((x) => x.id), now: kit.now() }),
          upcoming: await upcomingOrders(s, { siteId: d.siteId, stations: stations.map((x) => x.id), now: kit.now() }),
          stations: stations.map((x) => x.name),
          stationNames: Object.fromEntries(all.map((x) => [x.id, x.name])),
          courses: await getCourses(s),
          // Orders on the wait time screen that are ready: a number or first name only, so the kitchen can hand them over.
          pickup: (await boardOrders(s, { siteId: d.siteId, now: kit.now() }))
            .filter((o) => o.state === "ready")
            .map((o) => ({ id: o.id, number: o.number, name: o.name, since: o.since })),
        };
      });
      return c.json({ ...answer, now: kit.now() });
    });
    // How one dish of an open order is served: asked for after a tap on the dish, never part of the list of orders. Words and the
    // ids of its pictures; never a price.
    app.get("/tickets/:id/lines/:lineId/served", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      const served = await withCompany(db, d.companyId, (s) =>
        servingOfLine(s, { orderId: c.req.param("id") ?? "", lineId: c.req.param("lineId") ?? "", siteId: d.siteId }),
      );
      if (!served) return c.json({ error: "That dish isn't on an open order any more." }, 404);
      return c.json(served);
    });
    /** A picture of how that dish is served; any other picture is "not there". */
    app.get("/tickets/:id/lines/:lineId/served-picture/:imageId", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const imageId = c.req.param("imageId") ?? "";
      const image = (await closed(d))
        ? null
        : await withCompany(db, d.companyId, async (s) => {
            const served = await servingOfLine(s, {
              orderId: c.req.param("id") ?? "",
              lineId: c.req.param("lineId") ?? "",
              siteId: d.siteId,
            });
            return served?.photos.includes(imageId) ? getImage(s, imageId) : null;
          });
      if (!image || !["image/jpeg", "image/png", "image/webp"].includes(image.mime))
        return c.json({ error: "That picture isn't there." }, 404);
      c.header("Content-Type", image.mime);
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Cache-Control", "private, max-age=3600");
      return c.body(image.data as Uint8Array<ArrayBuffer>);
    });
    app.post("/tickets/:id/accept", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      const order = await withCompany(db, d.companyId, async (s) =>
        acceptOrder(s, {
          orderId: c.req.param("id") ?? "",
          siteId: d.siteId,
          stations: (await mine(s, d)).map((x) => x.id),
          now: kit.now(),
        }),
      );
      return c.json({ order });
    });
    // Someone hands a ready order to the guest: it leaves the wait time screen.
    app.post("/tickets/:id/handed-over", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      await withCompany(db, d.companyId, (s) => handOver(s, { orderId: c.req.param("id") ?? "", siteId: d.siteId }));
      return c.json({ ok: true });
    });
    // A cook starts a parked order early: it is then a normal order on every display. The person who booked it is told.
    app.post("/tickets/:id/release", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      await withCompany(db, d.companyId, (s) =>
        releaseOrder(s, { orderId: c.req.param("id") ?? "", siteId: d.siteId, by: d.deviceId, now: kit.now() }),
      );
      return c.json({ ok: true });
    });
    // One dish of the order (`lineId`), or every dish of it that is this display's.
    app.post("/tickets/:id/done", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      const input = (await c.req.json().catch(() => ({}))) as { lineId?: unknown };
      if (input.lineId != null && typeof input.lineId !== "string") throw new InputError("The dish is not valid.", "lineId");
      const order = await withCompany(db, d.companyId, async (s) => {
        const ticket = await finishLines(s, {
          orderId: c.req.param("id") ?? "",
          siteId: d.siteId,
          stations: (await mine(s, d)).map((x) => x.id),
          lineId: (input.lineId as string | null | undefined) ?? null,
          userId: null,
          deviceId: d.deviceId,
          now: kit.now(),
        });
        await tellPartnersOrderReady(s, d.siteId, ticket, (input.lineId as string | null | undefined) ?? null, kit.now());
        return ticket;
      });
      return c.json({ order });
    });

    // Correcting an order from the display: take back the Accept, change how many, take a dish off. Own dishes that are not done only.
    app.post("/tickets/:id/correct", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      const input = (await c.req.json().catch(() => ({}))) as { unaccept?: unknown; lines?: unknown };
      const order = await withCompany(db, d.companyId, async (s) =>
        correctOrder(s, {
          orderId: c.req.param("id") ?? "",
          siteId: d.siteId,
          stations: (await mine(s, d)).map((x) => x.id),
          unaccept: input.unaccept,
          lines: input.lines,
          now: kit.now(),
        }),
      );
      return c.json({ order });
    });

    // The kitchen tells front of house: more wait on a dish (`minutes`, negative takes some back), counted by every display's timer.
    app.post("/tickets/:id/wait", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      const input = (await c.req.json().catch(() => ({}))) as { lineId?: unknown; minutes?: unknown };
      const order = await withCompany(db, d.companyId, async (s) =>
        addWait(s, {
          orderId: c.req.param("id") ?? "",
          siteId: d.siteId,
          stations: (await mine(s, d)).map((x) => x.id),
          lineId: input.lineId,
          minutes: input.minutes,
          now: kit.now(),
        }),
      );
      return c.json({ order });
    });
    // ... or that a dish is out of stock (`out` false: it is there after all). The dish is marked sold out on the menu as well, like
    // the tap in the app, so nobody books it again; the change is the screen's, and can be undone like any other.
    app.post("/tickets/:id/out", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      const no = await closed(d);
      if (no) return c.json({ error: no }, 403);
      const input = (await c.req.json().catch(() => ({}))) as { lineId?: unknown; out?: unknown };
      if (input.out != null && typeof input.out !== "boolean") throw new InputError("Say whether it is out of stock.", "out");
      const out = input.out !== false;
      const order = await withCompany(db, d.companyId, async (s) => {
        const done = await markOut(s, {
          orderId: c.req.param("id") ?? "",
          siteId: d.siteId,
          stations: (await mine(s, d)).map((x) => x.id),
          lineId: input.lineId,
          out,
          now: kit.now(),
        });
        if (done.menuItemId)
          await setSoldOut(s, { userId: null, source: "device", batchId: crypto.randomUUID(), now: kit.now() }, done.menuItemId, out);
        return done.order;
      });
      return c.json({ order });
    });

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
          siteId: d.siteId,
        }),
      );
      return c.json({ ok: true, duplicate: done.duplicate }, 201);
    });
  };
}
