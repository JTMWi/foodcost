import type { Hono } from "hono";
import {
  addAvailability,
  answerRequest,
  askTimeOff,
  decideTimeOff,
  listAvailability,
  listShifts,
  listTimeOff,
  openRequests,
  publishes,
  removeAvailability,
  withdrawTimeOff,
  type AvailabilityInput,
} from "@foodcost/roster";
import { planGuard } from "./plan-guard.ts";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The planners' side of what people say and ask (ADR 0019): when they can work, days off to approve, requests
 * for open shifts, and who has seen a publish. Reading needs `roster read`, answering `roster write`. The
 * notes people write are for planners: someone who can only read the roster gets the days without them.
 */
export function leaveRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  const guard = planGuard(k);
  const text = (v: unknown) => (v == null ? "" : String(v));

  app.get("/availability", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const notes = allowed(c, "roster", "write");
    const entries = await run(c, (s) => listAvailability(s, { staffId: c.req.query("staffId") || null }));
    return c.json({ availability: notes ? entries : entries.map((e) => ({ ...e, note: null })) });
  });
  app.post("/availability", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<AvailabilityInput & { staffId?: unknown }>(c);
    const out = await guard.people(c, [text(input.staffId)]);
    if (out) return out;
    const ctx = changeContext(c);
    return c.json({ entry: await run(c, (s) => addAvailability(s, ctx, text(input.staffId), input)), batchId: ctx.batchId }, 201);
  });
  app.delete("/availability/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.rowOf(c, "availability", c.req.param("id"));
    if (out) return out;
    const ctx = changeContext(c);
    await run(c, (s) => removeAvailability(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });

  app.get("/time-off", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const notes = allowed(c, "roster", "write");
    const q = { staffId: c.req.query("staffId") || null, from: c.req.query("from") || null, to: c.req.query("to") || null };
    const requests = await run(c, (s) => listTimeOff(s, q));
    return c.json({ timeOff: notes ? requests : requests.map((r) => ({ ...r, note: null, answer: null })) });
  });
  /** A planner writes down days off that are already agreed. */
  app.post("/time-off", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<{ staffId?: unknown; from?: unknown; to?: unknown; note?: unknown }>(c);
    const out = await guard.people(c, [text(input.staffId)]);
    if (out) return out;
    const ctx = changeContext(c);
    return c.json(
      { request: await run(c, (s) => askTimeOff(s, ctx, text(input.staffId), input, { approved: true })), batchId: ctx.batchId },
      201,
    );
  });
  app.post("/time-off/:id/answer", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.rowOf(c, "time_off", c.req.param("id"));
    if (out) return out;
    const input = await body<{ approve?: unknown; answer?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({
      ...(await run(c, (s) => decideTimeOff(s, ctx, c.req.param("id"), input, Date.now(), k.productName))),
      batchId: ctx.batchId,
    });
  });
  app.delete("/time-off/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.rowOf(c, "time_off", c.req.param("id"));
    if (out) return out;
    const ctx = changeContext(c);
    await run(c, (s) => withdrawTimeOff(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });

  /** Requests for open shifts that wait for an answer, with the shifts they are about. */
  app.get("/shift-requests", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json(
      await run(c, async (s) => {
        const requests = await openRequests(s);
        const ids = new Set(requests.map((r) => r.shiftId));
        const rows = ids.size
          ? await s
              .selectFrom("shifts")
              .select("day")
              .where("id", "in", [...ids])
              .execute()
          : [];
        const days = rows.map((r) => r.day).sort();
        const shifts = days.length ? (await listShifts(s, { from: days[0]!, to: days.at(-1)! })).filter((x) => ids.has(x.id)) : [];
        return { requests, shifts };
      }),
    );
  });
  app.post("/shift-requests/:id/answer", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const out = await guard.rowOf(c, "shift_requests", c.req.param("id"));
    if (out) return out;
    const input = await body<{ accept?: unknown }>(c);
    const ctx = changeContext(c);
    return c.json({ ...(await run(c, (s) => answerRequest(s, ctx, c.req.param("id"), input))), batchId: ctx.batchId });
  });

  /** A site's last publishes and who confirmed seeing them. */
  app.get("/roster/seen", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    return c.json({ publishes: await run(c, (s) => publishes(s, c.req.query("siteId") ?? "")) });
  });
}
