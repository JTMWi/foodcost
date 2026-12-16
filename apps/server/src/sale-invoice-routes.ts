import type { Context, Hono } from "hono";
import { getSeller, invoiceOf, setSeller } from "@foodcost/accounting";
import type { Env, Kit } from "./route-kit.ts";

/**
 * The invoice as a document (ADR 0035, amendment): the seller's own details, typed once, and the document of an issued invoice or
 * credit note, read back from the books. Printing is the browser's job; nothing is sent to the customer from here.
 */
export function saleInvoiceRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  const can = (c: Context<Env>, action: "read" | "write") => allowed(c, "books", action);

  app.get("/books/seller", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, getSeller));
  });
  app.put("/books/seller", async (c) => {
    if (!can(c, "write")) return refuse(c);
    const input = await body<Record<string, unknown>>(c);
    return c.json(await run(c, (s) => setSeller(s, input)));
  });
  app.get("/books/sales/:id/invoice", async (c) => {
    if (!can(c, "read")) return refuse(c);
    return c.json(await run(c, (s) => invoiceOf(s, c.req.param("id"))));
  });
}
