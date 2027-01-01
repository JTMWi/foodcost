import type { Hono } from "hono";
import { dishStations, getCourses, limitReached } from "@foodcost/kitchen";
import {
  bookOrder,
  refuseWhereTillSigns,
  cancelParked,
  confirmNotice,
  moveParked,
  openOrders,
  orderNotices,
  parkAgain,
  parkedOrders,
  releaseOrder,
  handOver,
  boardOrders,
  setBoard,
} from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Orders for the kitchen, booked by people (ADR 0029, amendment "orders, courses and the timer"): front of house picks dishes for a
 * table or a name and sends them to the kitchen as one order. No answer carries a price, so the switch `order book` can be given to
 * someone who sees no prices. The kitchen's side (accept, done) is the display's, in `screen-orders-routes.ts`. What the kitchen says
 * about an order (extra wait, out of stock) comes back as notices: the person who booked it gets them at once, the others who book
 * orders when it was not confirmed in time, and one tap confirms.
 */
export function kitchenOrderRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  // What can be ordered at a site: the dishes with their category and course, and the courses in serving order.
  app.get("/orders/menu", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json(
      await run(c, async (s) => {
        const soldOut = new Set([
          ...(await s.selectFrom("menu_items").select("id").where("sold_out", "=", 1).where("archived_at", "is", null).execute()).map(
            (d) => d.id,
          ),
          ...(await limitReached(s, { siteId: siteId || null })),
        ]);
        const dishes = (await dishStations(s, siteId)).map((d) => ({
          id: d.id,
          name: d.name,
          category: d.category,
          course: d.course,
          addons: d.addons.map((a) => ({ id: a.id, name: a.name })),
          soldOut: soldOut.has(d.id),
        }));
        return { dishes, courses: await getCourses(s) };
      }),
    );
  });
  // Sites whose orders are taken at our registered till, where they are signed: the apps hide Book order there.
  app.get("/orders/at-till", async (c) => {
    if (!allowed(c, "order", "read") && !allowed(c, "order", "book")) return refuse(c);
    return c.json(
      await run(c, async (s) => {
        const sites = await s.selectFrom("sites").select(["id", "fiscal_mode"]).where("archived_at", "is", null).execute();
        const siteIds = sites.filter((x) => x.fiscal_mode === "own_till").map((x) => x.id);
        return { siteIds, all: sites.length > 0 && siteIds.length === sites.length };
      }),
    );
  });
  app.get("/orders/open", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json({ orders: await run(c, (s) => openOrders(s, { siteId })) });
  });
  // Orders booked for later and still waiting for their time (`parked`), soonest first.
  app.get("/orders/parked", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json({ orders: await run(c, (s) => parkedOrders(s, { siteId })), now: Date.now() });
  });
  // The orders on the wait time screen that nobody gave to the guest yet (a number or a first name and a state, no dishes), oldest first.
  app.get("/orders/board", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json({ orders: await run(c, (s) => boardOrders(s, { siteId, readyMinutes: 120 })) });
  });
  app.post("/orders", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const input = await body<{
      siteId?: unknown;
      label?: unknown;
      note?: unknown;
      kind?: unknown;
      guests?: unknown;
      lines?: unknown;
      readyAt?: unknown;
      board?: unknown;
      boardName?: unknown;
    }>(c);
    const id = await run(c, async (s) => {
      await refuseWhereTillSigns(s, input.siteId);
      return bookOrder(s, {
        siteId: input.siteId,
        label: input.label,
        note: input.note,
        kind: input.kind,
        guests: input.guests,
        lines: input.lines,
        readyAt: input.readyAt,
        board: input.board,
        boardName: input.boardName,
        userId: c.get("member").userId,
      });
    });
    return c.json({ id }, 201);
  });
  // The wait time screen: an order is put on it or taken off (and given a first name), and someone gives a finished order to the guest.
  app.put("/orders/:id/board", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    const input = await body<{ board?: unknown; name?: unknown }>(c);
    return c.json(await run(c, (s) => setBoard(s, { orderId: c.req.param("id"), siteId, board: input.board, name: input.name })));
  });
  app.post("/orders/:id/handed-over", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    await run(c, (s) => handOver(s, { orderId: c.req.param("id"), siteId }));
    return c.json({ ok: true });
  });
  // A server lets a parked order go now; a released one that nobody started can wait again; its time can move; it can be taken off.
  app.post("/orders/:id/release", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    const order = await run(c, (s) => releaseOrder(s, { orderId: c.req.param("id"), siteId, by: c.get("member").userId, byUser: true }));
    return c.json({ order });
  });
  app.post("/orders/:id/park-again", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json({ order: await run(c, (s) => parkAgain(s, { orderId: c.req.param("id"), siteId })) });
  });
  app.put("/orders/:id/ready-at", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    const input = await body<{ readyAt?: unknown }>(c);
    return c.json({ order: await run(c, (s) => moveParked(s, { orderId: c.req.param("id"), siteId, readyAt: input.readyAt })) });
  });
  app.delete("/orders/:id", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    await run(c, (s) => cancelParked(s, { orderId: c.req.param("id"), siteId }));
    return c.json({ ok: true });
  });
  app.get("/orders/notices", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    return c.json({ notices: await run(c, (s) => orderNotices(s, { userId: c.get("member").userId, siteId })) });
  });
  app.post("/orders/notices/:id/seen", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    if (!(await run(c, (s) => confirmNotice(s, { id: c.req.param("id"), userId: c.get("member").userId }))))
      return c.json({ error: "That message is gone." }, 404);
    return c.json({ ok: true });
  });
}
