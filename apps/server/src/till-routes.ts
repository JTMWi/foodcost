import type { Hono } from "hono";
import { claimTill, listTills, revokeDevice } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The hubs of our own till, from the back office (ADR 0011): whoever may change devices types the code a hub shows and picks its
 * site; the hub then collects its token once. A site has one hub. Removing one stops it at once and asks for the password again,
 * because a till that can't reach Foodcost keeps selling but sends nothing back.
 */
export function tillRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, body, log, passwordAgain } = k;
  app.get("/tills", async (c) => {
    if (!allowed(c, "device", "read")) return refuse(c);
    return c.json({ tills: await listTills(db, c.get("member").companyId) });
  });
  app.post("/tills", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const input = await body<{ code?: unknown; siteId?: unknown; name?: unknown }>(c);
    if (typeof input.code !== "string" || typeof input.siteId !== "string" || typeof input.name !== "string")
      throw new InputError("Type the code the till shows, choose its site and give it a name.", "code");
    const made = await claimTill(db, c.get("member").companyId, { code: input.code, siteId: input.siteId, name: input.name });
    await log(c, "till.enrolled", { till: input.name, site: input.siteId });
    return c.json({ id: made.deviceId }, 201);
  });
  app.delete("/tills/:id", async (c) => {
    if (!allowed(c, "device", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const companyId = c.get("member").companyId;
    if (
      !(await listTills(db, companyId)).some((t) => t.id === c.req.param("id")) ||
      !(await revokeDevice(db, companyId, c.req.param("id")))
    )
      return c.json({ error: "That till isn't enrolled any more." }, 404);
    await log(c, "till.removed", { id: c.req.param("id") });
    return c.json({ ok: true });
  });
}
