import type { Context, Hono } from "hono";
import { plannersOf } from "@foodcost/auth";
import { InputError, type CompanyScope } from "@foodcost/db";
import {
  answerSwap,
  declineSwap,
  feedOf,
  makeFeed,
  mySwaps,
  offerShift,
  queuePlannerPushes,
  removeFeed,
  staffOfUser,
  swapsToAnswer,
  takeSwap,
  withdrawSwap,
} from "@foodcost/roster";
import { planGuard } from "./plan-guard.ts";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Shift swaps and the private calendar address (ADR 0026). A person's own offers and yeses are found from their
 * login, never from an id in the request; a planner answers (`roster publish`, because a yes publishes the moved
 * shifts). The calendar feed itself is served in app.ts, without a sign-in: the secret in its address is the key.
 */
export function swapRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body, company, log } = k;
  const guard = planGuard(k);
  const me = async (c: Context<Env>, s: CompanyScope) => {
    const person = await staffOfUser(s, c.get("member").userId);
    if (!person) throw new InputError("Your login isn't linked to a person in the staff list yet. Ask your manager to link it.", "me");
    return person;
  };
  const todayOf = () => new Date().toISOString().slice(0, 10);

  app.get("/my/swaps", async (c) =>
    c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        if (!person) return { me: null };
        return { me: person, ...(await mySwaps(s, person.id)) };
      }),
    ),
  );
  app.post("/my/swaps", async (c) => {
    const input = await body<{ shiftId?: unknown; toStaffId?: unknown; swapShiftId?: unknown; note?: unknown }>(c);
    return c.json(await run(c, async (s) => offerShift(s, (await me(c, s)).id, input)), 201);
  });
  app.post("/my/swaps/:id/take", async (c) => {
    const planners = await plannersOf(k.db, c.get("member").companyId);
    await run(c, async (s) => {
      await takeSwap(s, c.req.param("id"), (await me(c, s)).id);
      await queuePlannerPushes(s, planners, { what: "swap", id: c.req.param("id") });
    });
    return c.json({ ok: true });
  });
  app.post("/my/swaps/:id/decline", async (c) => {
    await run(c, async (s) => declineSwap(s, c.req.param("id"), (await me(c, s)).id));
    return c.json({ ok: true });
  });
  app.delete("/my/swaps/:id", async (c) => {
    await run(c, async (s) => withdrawSwap(s, c.req.param("id"), (await me(c, s)).id));
    return c.json({ ok: true });
  });

  app.get("/swaps", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    return c.json(await run(c, (s) => swapsToAnswer(s)));
  });
  app.post("/swaps/:id/answer", async (c) => {
    if (!allowed(c, "roster", "publish")) return refuse(c);
    const out = await guard.swap(c, c.req.param("id"));
    if (out) return out;
    const input = await body<{ approve?: unknown; answer?: unknown }>(c);
    const ctx = changeContext(c);
    const userId = c.get("member").userId;
    const { country } = await company(c);
    return c.json(
      await run(c, (s) => answerSwap(s, ctx, c.req.param("id"), input, { userId, country, today: todayOf(), productName: k.productName })),
    );
  });

  /** The person's own calendar address: whether there is one, and a new one (shown once, the old one stops working). */
  app.get("/my/calendar", async (c) =>
    c.json(
      await run(c, async (s) => {
        const person = await staffOfUser(s, c.get("member").userId);
        return person ? { me: person, ...(await feedOf(s, person.id)) } : { me: null };
      }),
    ),
  );
  app.post("/my/calendar", async (c) => {
    const { companyId } = c.get("member");
    const { token } = await run(c, async (s) => makeFeed(s, companyId, (await me(c, s)).id));
    await log(c, "calendar.feed_made");
    return c.json({ url: `${k.baseURL.replace(/\/+$/, "")}/api/calendar/${token}.ics` }, 201);
  });
  app.delete("/my/calendar", async (c) => {
    await run(c, async (s) => removeFeed(s, (await me(c, s)).id));
    await log(c, "calendar.feed_removed");
    return c.json({ ok: true });
  });
}
