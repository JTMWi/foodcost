import type { Hono } from "hono";
import { InputError, type Sealer } from "@foodcost/db";
import {
  addPartner,
  listDeliveries,
  listPartners,
  listTokens,
  makeToken,
  revokeToken,
  LIMITS,
  PARTNER_EVENTS,
  queuePartnerEvent,
  removePartner,
  retryDelivery,
  rotateSecret,
  updatePartner,
} from "@foodcost/partners";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Partners, the owner's side (ADR 0049, phase 1): outside programs the business chose to tell about what happens. Everything needs
 * `settings write`, behind the back office door; making one, a new secret and taking one away ask for the password again. The
 * secret is answered once, when it is made. A partner can only be told things: it can change nothing here.
 */
export function partnerRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, run, body, passwordAgain, log } = k;
  const needSealer = (): Sealer => {
    if (!sealer)
      throw new InputError("This install has no seal key, so a partner's secret can't be kept. Ask whoever runs the server to set one.");
    return sealer;
  };

  app.get("/partners", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json({ partners: await run(c, (s) => listPartners(s)), events: PARTNER_EVENTS, ready: sealer !== null });
  });
  app.post("/partners", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<{ name?: unknown; url?: unknown; events?: unknown; siteIds?: unknown; hooks?: unknown }>(c);
    const made = await run(c, (s) => addPartner(s, needSealer(), input));
    await log(c, "partner.added", { partner: made.partner.id, url: made.partner.url });
    return c.json(made, 201);
  });
  app.put("/partners/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const input = await body<{ name?: unknown; url?: unknown; events?: unknown; siteIds?: unknown; hooks?: unknown; enabled?: unknown }>(c);
    // A new address sends messages somewhere else, and a question the till may ask (above all a payment it can accept, a discount it
    // applies) lets a partner decide what a till does: both ask for the password like a new partner does.
    if (input.url !== undefined || input.hooks !== undefined) {
      const again = passwordAgain(c);
      if (again) return again;
    }
    const partner = await run(c, (s) => updatePartner(s, c.req.param("id"), input));
    if (!partner) return c.json({ error: "That partner isn't here any more." }, 404);
    await log(c, "partner.changed", {
      partner: partner.id,
      enabled: partner.enabled,
      ...(input.hooks !== undefined ? { hooks: partner.hooks.map((h) => h.kind) } : {}),
    });
    return c.json(partner);
  });
  app.post("/partners/:id/secret", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const secret = await run(c, (s) => rotateSecret(s, needSealer(), c.req.param("id")));
    if (!secret) return c.json({ error: "That partner isn't here any more." }, 404);
    await log(c, "partner.secret_changed", { partner: c.req.param("id") });
    return c.json({ secret });
  });
  app.delete("/partners/:id", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    if (!(await run(c, (s) => removePartner(s, c.req.param("id"))))) return c.json({ error: "That partner isn't here any more." }, 404);
    await log(c, "partner.removed", { partner: c.req.param("id") });
    return c.json({ ok: true });
  });
  app.get("/partners/:id/deliveries", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json(await run(c, (s) => listDeliveries(s, c.req.param("id"))));
  });
  app.post("/partners/:id/deliveries/:deliveryId/retry", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    if (!(await run(c, (s) => retryDelivery(s, c.req.param("id"), c.req.param("deliveryId")))))
      return c.json({ error: "Only a message that failed can be sent again." }, 409);
    return c.json({ ok: true });
  });
  // Keys that let a partner put orders in the kitchen (phase 5). Making one and revoking one ask for the password; the token is answered once.
  app.get("/partners/:id/tokens", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    return c.json({ tokens: await run(c, (s) => listTokens(s, c.req.param("id"))), limits: LIMITS });
  });
  app.post("/partners/:id/tokens", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const input = await body<{ siteId?: unknown; label?: unknown; ordersPerHour?: unknown; linesMax?: unknown; aheadDays?: unknown }>(c);
    const made = await run(c, (s) => makeToken(s, c.get("member").companyId, c.req.param("id"), input));
    await log(c, "partner.token_made", { partner: c.req.param("id"), key: made.key.id, site: made.key.siteId });
    return c.json(made, 201);
  });
  app.delete("/partners/:id/tokens/:tokenId", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    if (!(await run(c, (s) => revokeToken(s, c.req.param("id"), c.req.param("tokenId")))))
      return c.json({ error: "That key isn't here any more." }, 404);
    await log(c, "partner.token_revoked", { partner: c.req.param("id"), key: c.req.param("tokenId") });
    return c.json({ ok: true });
  });
  // A test message with made-up figures, so the owner can see the partner answer before anything real happens.
  app.post("/partners/:id/test", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const id = c.req.param("id");
    const queued = await run(c, async (s) => {
      const p = (await listPartners(s)).find((x) => x.id === id);
      if (!p) return null;
      const key = `test:${crypto.randomUUID()}`;
      // The test goes to this partner only, whatever it listens for: it is a test of the address and the signature.
      return queuePartnerEvent(
        s,
        { key, event: "sale.closed", siteId: null, at: Date.now(), data: { test: true, totalCents: 0 } },
        Date.now(),
        [id],
      );
    });
    if (queued === null) return c.json({ error: "That partner isn't here any more." }, 404);
    return c.json({ queued });
  });
}
