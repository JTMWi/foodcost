import type { Hono } from "hono";
import { dishStations, getCourses } from "@foodcost/kitchen";
import { bookOrder, confirmNotice, openOrders, orderNotices } from "@foodcost/stock";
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
        const soldOut = new Set(
          (await s.selectFrom("menu_items").select("id").where("sold_out", "=", 1).where("archived_at", "is", null).execute()).map(
            (d) => d.id,
          ),
        );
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
  app.get("/orders/open", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const siteId = c.req.query("siteId") ?? "";
    return c.json({ orders: await run(c, (s) => openOrders(s, { siteId })) });
  });
  app.post("/orders", async (c) => {
    if (!allowed(c, "order", "book")) return refuse(c);
    const input = await body<{ siteId?: unknown; label?: unknown; note?: unknown; lines?: unknown }>(c);
    const id = await run(c, (s) =>
      bookOrder(s, { siteId: input.siteId, label: input.label, note: input.note, lines: input.lines, userId: c.get("member").userId }),
    );
    return c.json({ id }, 201);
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
