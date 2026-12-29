import type { Hono } from "hono";
import { createApiToken, listApiTokens, listSecurityEvents, revokeApiToken } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/** Password confirmation, personal API tokens and the security log. */
export function accountRoutes(app: Hono<Env>, k: Kit) {
  const { db, confirmations, allowed, refuse, passwordAgain, body, log } = k;
  /** Whether this session typed its password in the last 10 minutes (the app asks before a download). */
  app.get("/confirm-password", async (c) => {
    const session = c.get("session");
    const recent = confirmations.recent(session);
    // `method` says what the app asks for: the password, or (a login with no password) a fresh sign-in with `provider`.
    const how = session ? await confirmations.how(session) : { method: "password", provider: null, fresh: false };
    return c.json({ recent, ...how });
  });
  app.post("/confirm-password", async (c) => {
    const session = c.get("session");
    if (!session) return c.json({ error: "Sign in first." }, 401);
    const input = await body<{ password?: unknown; provider?: unknown }>(c);
    if (input.provider === true) return confirmations.confirmProvider(c, session, c.get("member").companyId);
    return confirmations.confirm(c, session, typeof input.password === "string" ? input.password : "", c.get("member").companyId);
  });
  /** API tokens: everyone manages their own; owners and admins see and revoke everyone's in the business. */
  app.get("/api-tokens", async (c) => {
    const m = c.get("member");
    const all = allowed(c, "settings", "write");
    return c.json({ tokens: await listApiTokens(db, m.companyId, all ? {} : { userId: m.userId }), seesEveryone: all });
  });
  app.post("/api-tokens", async (c) => {
    // A token keeps working without the password, so making one asks for it again.
    const again = passwordAgain(c);
    if (again) return again;
    const m = c.get("member");
    const input = await body<{ name?: unknown; scope?: unknown; expiresInDays?: unknown }>(c);
    const made = await createApiToken(db, {
      companyId: m.companyId,
      userId: m.userId,
      name: input.name,
      scope: input.scope,
      expiresInDays: input.expiresInDays,
    });
    await log(c, "api_token.created", { token: made.view.name, scope: made.view.scope, prefix: made.view.prefix });
    return c.json({ ...made.view, token: made.token }, 201);
  });
  app.delete("/api-tokens/:id", async (c) => {
    const m = c.get("member");
    const ok = await revokeApiToken(db, m.companyId, c.req.param("id"), allowed(c, "settings", "write") ? {} : { userId: m.userId });
    if (!ok) return c.json({ error: "That token doesn't exist or was already revoked." }, 404);
    await log(c, "api_token.revoked", { id: c.req.param("id") });
    return c.json({ ok: true });
  });

  /** Sign-ins, lock-outs, role changes, restores and refusals: for owners and admins. */
  app.get("/security-log", async (c) => {
    if (!allowed(c, "settings", "write")) return refuse(c);
    const before = Number(c.req.query("before") ?? 0) || undefined;
    return c.json(
      await listSecurityEvents(db, c.get("member").companyId, {
        limit: Number(c.req.query("limit") ?? 100) || 100,
        ...(before ? { before } : {}),
      }),
    );
  });
}
