import type { Hono } from "hono";
import {
  cancelOrder,
  cleanGroup,
  createOrder,
  getOrder,
  joinOrders,
  leaveGroup,
  listOrders,
  markOrdered,
  orderSuggestions,
  orderTable,
  planNotes,
  receiveOrder,
  togetherTable,
  updateOrder,
  type OrderInput,
} from "@foodcost/stock";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/** Purchase orders. */
export function orderRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  // Ordering: managers and up make and send orders; whoever counts stock ticks off a delivery.
  // Prices only for roles that see costs. A CSV of one order with ?format=csv.
  app.get("/stock/orders/suggestions", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        orderSuggestions(s, {
          siteId: c.req.query("site") ?? null,
          withPrices: allowed(c, "cost", "read"),
          group: cleanGroup(c.req.query("group")),
        }),
      ),
    );
  });
  // What the suggestions cannot say about open plans: ingredients not tracked here, and kept-ready recipes that are short.
  app.get("/stock/orders/plan-notes", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => planNotes(s, { siteId: c.req.query("site") ?? null })));
  });
  app.get("/stock/orders", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    return c.json(await run(c, (s) => listOrders(s, { siteId: c.req.query("site") ?? null, withPrices: allowed(c, "cost", "read") })));
  });
  app.get("/stock/orders/:id", async (c) => {
    if (!allowed(c, "stock", "read")) return refuse(c);
    const o = await run(c, (s) => getOrder(s, c.req.param("id"), { withPrices: allowed(c, "cost", "read") }));
    const name = `order-${
      (o.vendorName || "supplier")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "supplier"
    }`;
    // `together=1`: the orders of the other sites that go out with it, in the same file.
    return csvOr(c, o, c.req.query("together") === "1" && o.together?.length ? togetherTable(o) : orderTable(o), name);
  });
  app.post("/stock/orders", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const b = await body<OrderInput>(c);
    const id = await run(c, (s) =>
      createOrder(s, {
        siteId: b.siteId ?? null,
        vendorId: b.vendorId ?? null,
        note: b.note ?? null,
        lines: b.lines,
        userId: c.get("member").userId,
      }),
    );
    return c.json(await run(c, (s) => getOrder(s, id, { withPrices: allowed(c, "cost", "read") })), 201);
  });
  app.put("/stock/orders/:id", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const b = await body<{ note?: string | null; lines?: OrderInput["lines"] }>(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await updateOrder(s, id, {
          ...("note" in b ? { note: b.note ?? null } : {}),
          ...(b.lines !== undefined ? { lines: b.lines } : {}),
        });
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/ordered", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await markOrdered(s, id, { userId: c.get("member").userId, via: "manual" });
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  // One order to a supplier for several sites: this draft and another site's draft for the same supplier go out together from now on.
  app.post("/stock/orders/:id/join", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const b = await body<{ orderId?: unknown }>(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await joinOrders(s, id, typeof b.orderId === "string" ? b.orderId : "");
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/leave", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await leaveGroup(s, id);
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/cancel", async (c) => {
    if (!allowed(c, "stock", "setup")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        await cancelOrder(s, id, { userId: c.get("member").userId });
        return getOrder(s, id, { withPrices: allowed(c, "cost", "read") });
      }),
    );
  });
  app.post("/stock/orders/:id/receive", async (c) => {
    const b = await body<{ lines?: { lineId: string; packs: number }[]; close?: boolean; receiptId?: string | null }>(c);
    // Closing an order with part of it missing is a manager's call; ticking off what came in is not.
    if (!allowed(c, "stock", b.close ? "setup" : "count")) return refuse(c);
    return c.json(
      await run(c, (s) =>
        receiveOrder(s, c.req.param("id"), {
          lines: b.lines ?? [],
          close: b.close === true,
          receiptId: b.receiptId ?? null,
          userId: c.get("member").userId,
          withPrices: allowed(c, "cost", "read"),
        }),
      ),
    );
  });
}
