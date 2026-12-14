import type { Hono } from "hono";
import { memberNames } from "@foodcost/auth";
import { listBatches, listChanges, undoBatch } from "@foodcost/db";
import { type Env, type Kit, type Resource } from "./route-kit.ts";

/** Change history and undo. */
export function historyRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, changeContext, run, log } = k;
  app.get("/history", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    return c.json(await run(c, (s) => listChanges(s, { limit: Number(c.req.query("limit") ?? 50) || 50 })));
  });
  /** One line per save, with the name of who saved it (members of this company only). */
  app.get("/history/saves", async (c) => {
    if (!allowed(c, "cost", "read")) return refuse(c);
    // ?before=<seq of the last save shown> gives the next page: every save can be reached, however old.
    const before = Number(c.req.query("before") ?? 0) || undefined;
    const saves = await run(c, (s) => listBatches(s, { limit: Number(c.req.query("limit") ?? 50) || 50, ...(before ? { before } : {}) }));
    const names = await memberNames(db, c.get("member").companyId, [
      ...new Set(saves.map((b) => b.userId).filter((x): x is string => !!x)),
    ]);
    return c.json(saves.map((b) => ({ ...b, by: b.userId ? (names.get(b.userId) ?? null) : null })));
  });
  // Undo puts rows back as they were, so it needs the right for every kind of row in the save:
  // a restore also brings back staff and contracts (HR) and sites.
  const UNDO_NEEDS: Record<string, [Resource, string]> = {
    staff: ["hr", "write"],
    employment_contracts: ["hr", "write"],
    positions: ["staff", "write"],
    staff_positions: ["staff", "write"],
    sites: ["settings", "write"],
    shifts: ["roster", "write"],
    shift_series: ["roster", "write"],
    staffing_needs: ["roster", "write"],
    roster_templates: ["roster", "write"],
    availability: ["roster", "write"],
    time_off: ["roster", "write"],
    staff_documents: ["hr", "write"],
    student_years: ["hr", "write"],
    shift_requests: ["roster", "write"],
    tasks: ["task", "write"],
    task_steps: ["task", "write"],
    task_assignments: ["task", "write"],
    stations: ["settings", "write"],
    menu_item_stations: ["device", "write"],
    devices: ["device", "write"],
    company_roles: ["roles", "write"],
  };
  app.post("/history/:batchId/undo", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const entities = await run(c, (s) =>
      s.selectFrom("changes").select("entity").distinct().where("batch_id", "=", c.req.param("batchId")).execute(),
    );
    if (entities.some(({ entity }) => UNDO_NEEDS[entity] && !allowed(c, ...UNDO_NEEDS[entity]))) {
      await log(c, "undo.refused", { batchId: c.req.param("batchId"), entities: entities.map((e) => e.entity) });
      return c.json(
        { error: "This save also changed staff or business settings, which your role can't change. Ask an owner or admin to undo it." },
        403,
      );
    }
    const ctx = changeContext(c);
    await run(c, (s) => undoBatch(s, ctx, c.req.param("batchId")));
    return c.json({ batchId: ctx.batchId });
  });
}
