import type { Hono } from "hono";
import type { Sealer } from "@foodcost/db";
import { addPaper, packFor, preparePaper, readerTools, readInvoice, type ReaderId } from "@foodcost/importer";
import { InputError } from "@foodcost/kitchen";
import { deliveryFromCharges, getRequest, proposeAnswers } from "@foodcost/requests";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Price requests, phase R3 (ADR 0039): a supplier's quote file (PDF, photo, CSV or Excel) is read by the invoice reader and its lines are
 * matched to the lines of the request by their words. The answer is a proposal only: the person confirms or fixes it on the answer form,
 * and saving goes through the ordinary answers route with the lines marked `read`. The file is kept under the supplier's papers. The file
 * is read between company transactions, never inside one. This file is the only place that joins requests and the invoice reader.
 */
export function priceRequestReadRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { allowed, refuse, run } = k;
  app.post("/price-requests/:id/read/:vendorId", async (c) => {
    if (!allowed(c, "request", "write") || !allowed(c, "price", "write")) return refuse(c);
    const reader = (c.req.query("reader") || "builtin") as ReaderId;
    if (!["builtin", "tesseract", "ai"].includes(reader))
      throw new InputError("Choose the built-in reader, Tesseract or the AI reader.", "reader");
    const bytes = Buffer.from(await c.req.arrayBuffer());
    const paper = preparePaper({ bytes, filename: c.req.query("filename"), kind: "price_list", note: "Quote read for a price request" });
    const id = c.req.param("id");
    const vendorId = c.req.param("vendorId");
    const { req, tools } = await run(c, async (s) => {
      const r = await getRequest(s, id);
      if (r.status !== "sent") throw new InputError("Mark the request as sent before you read a quote for it.");
      if (!r.suppliers.some((x) => x.vendorId === vendorId)) throw new InputError("That supplier is not on this request.", "vendorId");
      return { req: r, tools: await readerTools(s, sealer, reader) };
    });
    let read;
    try {
      read = await readInvoice(bytes, reader, tools);
    } catch (e) {
      return c.json({ error: String((e as Error)?.message ?? e).slice(0, 400), field: "file" }, reader === "ai" ? 502 : 422);
    }
    const found = read.lines.map((l) => {
      const p = packFor(l, null);
      return {
        description: l.description,
        packPriceCents: Math.round(p.price * 100),
        packQty: p.packQty,
        packUnit: p.packUnit,
        assumed: p.from === "assumed",
      };
    });
    const out = proposeAnswers(
      req.lines.map((l) => ({ id: l.id, name: l.name })),
      found,
    );
    const paperId = await run(c, (s) => addPaper(s, vendorId, paper, { userId: c.get("member").userId }));
    return c.json({
      ...out,
      deliveryCostCents: deliveryFromCharges(read.charges ?? []),
      warnings: read.warnings,
      reader: read.used,
      paperId,
    });
  });
}
