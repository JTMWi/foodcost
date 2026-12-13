import type { Hono } from "hono";
import { getAllergenDisplay } from "@foodcost/kitchen";
import { allergenSuggestions } from "@foodcost/importer";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Allergen suggestions for one ingredient from the databases that know its barcodes (ADR 0028, phase 3). Whoever may save an
 * ingredient may ask; the answer only ever suggests, and the person saves what they accept. Nothing is asked while the allergen
 * display is off. The outside service is asked between company transactions, never inside one.
 */
export function allergenRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, run } = k;
  app.get("/ingredients/:id/allergen-suggestions", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const id = c.req.param("id");
    const { on, exists } = await run(c, async (s) => ({
      on: await getAllergenDisplay(s),
      exists: !!(await s.selectFrom("ingredients").select("id").where("id", "=", id).executeTakeFirst()),
    }));
    if (!exists) return c.json({ error: "That ingredient no longer exists." }, 404);
    if (!on) return c.json({ off: true, hasBarcode: false, suggestions: [], errors: [] });
    const out = await allergenSuggestions(db, c.get("member").companyId, id, { refresh: c.req.query("refresh") === "1" });
    return c.json({ off: false, ...out });
  });
}
