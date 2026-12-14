import type { Hono } from "hono";
import { addPaper, listPapers, paperFile, preparePaper, removePaper, supplierOverview, supplierOverviewTable } from "@foodcost/importer";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/** Supplier statistics, phase 4: what was bought and how it was delivered, and the kept papers of a supplier. */
export function supplierRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, passwordAgain, log } = k;
  /**
   * Per supplier in a period (?period=30|90|365|year): what the applied invoices add up to, the price change weighted by what
   * was bought, and how the received orders came in. For people who read reports and see prices; never for cooks.
   */
  app.get("/reports/suppliers/overview", async (c) => {
    if (!allowed(c, "report", "read") || !allowed(c, "price", "read") || !allowed(c, "cost", "read")) return refuse(c);
    const report = await run(c, (s) => supplierOverview(s, c.req.query("period") ?? "30"));
    return csvOr(c, report, supplierOverviewTable(report.suppliers), "supplier-overview");
  });

  // Papers are price information like the suppliers themselves: whoever sees suppliers reads them, whoever edits prices adds one.
  app.get("/vendors/:id/papers", async (c) => {
    if (!allowed(c, "price", "read")) return refuse(c);
    return c.json(await run(c, (s) => listPapers(s, c.req.param("id"))));
  });
  /** Raw file body; ?kind=delivery_note|contract|price_list|credit_note|other&filename=&date=&note=. */
  app.post("/vendors/:id/papers", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const paper = preparePaper({
      bytes: Buffer.from(await c.req.arrayBuffer()),
      filename: c.req.query("filename"),
      kind: c.req.query("kind"),
      date: c.req.query("date"),
      note: c.req.query("note"),
    });
    const id = await run(c, (s) => addPaper(s, c.req.param("id"), paper, { userId: c.get("member").userId }));
    return c.json({ id }, 201);
  });
  app.get("/vendor-papers/:id/file", async (c) => {
    if (!allowed(c, "price", "read")) return refuse(c);
    const f = await run(c, (s) => paperFile(s, c.req.param("id")));
    if (!f) return c.json({ error: "That paper is no longer kept." }, 404);
    c.header("Content-Type", f.mime || "application/octet-stream");
    c.header("Content-Disposition", `attachment; filename="${f.filename.replace(/[^\w. -]/g, "_")}"`);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "private, no-store");
    return c.body(f.data as Uint8Array<ArrayBuffer>);
  });
  // Papers are kept for good, so taking one away asks for the password again and is written in the security log.
  app.delete("/vendor-papers/:id", async (c) => {
    if (!allowed(c, "price", "write")) return refuse(c);
    const again = passwordAgain(c);
    if (again) return again;
    const id = c.req.param("id");
    const gone = await run(c, (s) => removePaper(s, id));
    if (!gone) return c.json({ error: "That paper is no longer kept." }, 404);
    await log(c, "supplier_paper.deleted", { paper: id });
    return c.json({ ok: true });
  });
}
