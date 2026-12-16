import type { Context, Hono } from "hono";
import { holdersOf, listRoles, PRESETS, removeRole, saveRole, SWITCHES, TASK_LEVELS, type RoleInput } from "@foodcost/auth";
import { ConflictError, InputError } from "@foodcost/db";
import type { Env, Kit } from "./route-kit.ts";
import { sayOf } from "./say.ts";

/**
 * Roles a business can make and change (ADR 0027), under /api/kitchen/roles. Reading needs `roles read` (owners, admins),
 * making, changing and deleting `roles write` (owners). The rules (Owner and Admin are fixed, nobody gives rights they
 * don't have, a role someone holds is not deleted) are in `@foodcost/auth` `role-admin.ts`. Saving a role with rights over
 * people or roles asks for the password again. Every save is a change in the history (so it can be undone) and a line in the
 * security log. Giving roles to people is in `team-routes.ts`.
 */
export function roleRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, changeContext, run, body, passwordAgain, log } = k;

  const fail = (c: Context<Env>, e: unknown) => {
    if (!(e instanceof InputError)) throw e;
    return c.json({ error: e.message, field: e.field, ...sayOf(e) }, e instanceof ConflictError ? 409 : 400);
  };
  /** Rights over people or roles, or the Owner role itself: worth the password again. */
  const big = (switches: unknown) =>
    Array.isArray(switches) && switches.some((s) => typeof s === "string" && (s.startsWith("hr.") || s.startsWith("roles.")));

  app.get("/roles", async (c) => {
    if (!allowed(c, "roles", "read")) return refuse(c);
    const m = c.get("member");
    return c.json({
      roles: await listRoles(db, m.companyId),
      presets: PRESETS,
      switches: SWITCHES,
      levels: TASK_LEVELS,
      // What this person may give: a role can have only rights its maker has, and a task level up to their own.
      you: { switches: [...m.access.switches], taskLevel: m.access.taskLevel },
    });
  });

  const save = async (c: Context<Env>, key: string | null) => {
    if (!allowed(c, "roles", "write")) return refuse(c);
    const input = await body<RoleInput>(c);
    if (big(input.switches)) {
      const again = passwordAgain(c);
      if (again) return again;
    }
    const m = c.get("member");
    const ctx = changeContext(c);
    try {
      const made = await run(c, (s) => saveRole(s, ctx, m.access, key ? { ...input, key } : { ...input, key: undefined }));
      await log(c, key ? "role.changed" : "role.made", { role: made });
      return c.json({ key: made, roles: await listRoles(db, m.companyId) }, key ? 200 : 201);
    } catch (e) {
      return fail(c, e);
    }
  };
  app.post("/roles", (c) => save(c, null));
  app.put("/roles/:key", (c) => save(c, c.req.param("key")));

  app.delete("/roles/:key", async (c) => {
    if (!allowed(c, "roles", "write")) return refuse(c);
    const m = c.get("member");
    const key = c.req.param("key");
    const ctx = changeContext(c);
    try {
      const held = await holdersOf(db, m.companyId, key);
      const out = await run(c, (s) => removeRole(s, ctx, key, held));
      await log(c, "role.removed", { role: key, reset: out.reset ? "1" : "0" });
      return c.json({ ...out, roles: await listRoles(db, m.companyId) });
    } catch (e) {
      return fail(c, e);
    }
  });
}
