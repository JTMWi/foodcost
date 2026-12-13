import type { Hono } from "hono";
import { memberNames } from "@foodcost/auth";
import { orderHistory, sendBack } from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Order History for people (ADR 0029, phase 2): what was sold today, and a guest sending a dish back. Names and amounts only, never a
 * price (the kitchen screen shows the same list through /api/screen/orders). `order read` and `order sendback` are their own switches
 * so front of house can have them without any stock rights.
 */
export function orderHistoryRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, run, body } = k;
  app.get("/orders/history", async (c) => {
    if (!allowed(c, "order", "read")) return refuse(c);
    const siteId = c.req.query("siteId") || null;
    const hours = Number(c.req.query("hours") ?? 12) || 12;
    const list = await run(c, (s) => orderHistory(s, { siteId, hours }));
    const names = await memberNames(db, c.get("member").companyId, [...new Set(list.map((e) => e.userId).filter((x): x is string => !!x))]);
    return c.json(list.map(({ userId, ...e }) => ({ ...e, by: userId ? (names.get(userId) ?? null) : null })));
  });
  app.post("/orders/:id/sent-back", async (c) => {
    if (!allowed(c, "order", "sendback")) return refuse(c);
    const input = await body<{ qty?: number | null; eventId?: string | null }>(c);
    const done = await run(c, (s) =>
      sendBack(s, {
        soldEventId: c.req.param("id"),
        qty: input.qty ?? null,
        eventId: input.eventId ?? null,
        userId: c.get("member").userId,
      }),
    );
    return c.json({ ok: true, duplicate: done.duplicate }, 201);
  });
}
