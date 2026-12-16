import type { Access } from "@foodcost/auth";
import type { Context, Hono } from "hono";
import { withCompany, type ChangeContext, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import {
  applyInvoice,
  cleanFilename,
  aiTestConfig,
  getInvoice,
  getInvoiceSettings,
  invoiceFile,
  listInvoices,
  readerTools,
  readInvoice,
  saveInvoicePreview,
  setInvoiceSettings,
  supplierPrices,
  testAiKey,
  type ApplyInput,
  type ReaderId,
} from "@foodcost/importer";
import { InputError } from "@foodcost/kitchen";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member } };
interface Helpers {
  allowed: (c: Context<Env>, resource: "price" | "cost" | "settings" | "stock", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
  changeContext: (c: Context<Env>) => ChangeContext;
  company: (c: Context<Env>) => Promise<{ pricesIncludeTax: boolean }>;
  /** Whether the business keeps stock (ADR 0034): with stock switched off an invoice still sets prices, and puts nothing into stock. */
  stockOn: (c: Context<Env>) => Promise<boolean>;
}

/**
 * Invoice and delivery-note import under /api/kitchen/invoices, for roles
 * that change prices and see costs (managers, admins, owners). The file is
 * read between two company transactions, never inside one: Tesseract takes
 * seconds and the AI reader is another host.
 */
export function invoiceRoutes(app: Hono<Env>, db: Db, sealer: Sealer | null, h: Helpers) {
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  const imports = (c: Context<Env>) => h.allowed(c, "price", "write") && h.allowed(c, "cost", "read");

  app.get("/invoices/settings", async (c) => {
    if (!imports(c)) return h.refuse(c);
    return c.json({ ...(await run(c, getInvoiceSettings)), editable: h.allowed(c, "settings", "write") });
  });
  app.put("/invoices/settings", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ ocr?: unknown; ai?: { provider?: unknown; model?: unknown; key?: unknown; clear?: unknown } }>(c);
    return c.json({ ...(await run(c, (s) => setInvoiceSettings(s, sealer, input))), editable: true });
  });

  /** Tries the AI key: the one in the form if typed, else the saved one. Nothing is saved. */
  app.post("/invoices/settings/test", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ provider?: unknown; model?: unknown; key?: unknown }>(c);
    const cfg = await run(c, (s) => aiTestConfig(s, sealer, input));
    return c.json(await testAiKey(cfg));
  });

  /** Raw file body; ?reader=builtin|tesseract|ai&filename=&vendorId=&vendorName=. Nothing in the price list changes. */
  app.post("/invoices/preview", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const reader = (c.req.query("reader") || "builtin") as ReaderId;
    if (!["builtin", "tesseract", "ai"].includes(reader))
      throw new InputError("Choose the built-in reader, Tesseract or the AI reader.", "reader");
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (!bytes.length) throw new InputError("Choose the invoice file first.", "file");
    const tools = await run(c, (s) => readerTools(s, sealer, reader));
    let read;
    try {
      read = await readInvoice(bytes, reader, tools);
    } catch (e) {
      return c.json({ error: String((e as Error)?.message ?? e).slice(0, 400), field: "file" }, reader === "ai" ? 502 : 422);
    }
    const preview = await run(c, (s) =>
      saveInvoicePreview(s, {
        bytes,
        read,
        filename: cleanFilename(c.req.query("filename")),
        vendorId: c.req.query("vendorId") || null,
        vendorName: c.req.query("vendorName") || "",
        userId: c.get("member").userId,
      }),
    );
    return c.json(preview, 201);
  });

  /** Applies the reviewed lines; `dryRun` only shows the effect on recipes and dishes. */
  app.post("/invoices/apply", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const input = await h.body<ApplyInput>(c);
    if (input.toStock && !h.allowed(c, "stock", "count")) return h.refuse(c);
    if (input.toStock && !(await h.stockOn(c)))
      return c.json(
        {
          error: "Stock is switched off for this business, so nothing can be put into stock. The prices can still be updated.",
          appOff: "stock",
        },
        403,
      );
    const ctx = h.changeContext(c);
    const co = await h.company(c);
    return c.json(await run(c, (s) => applyInvoice(s, ctx, input, co)));
  });

  app.get("/invoices", async (c) => {
    if (!imports(c)) return h.refuse(c);
    return c.json(await run(c, listInvoices));
  });
  app.get("/invoices/suppliers", async (c) => {
    if (!imports(c)) return h.refuse(c);
    return c.json(await run(c, (s) => supplierPrices(s, { all: c.req.query("all") === "1" })));
  });
  app.get("/invoices/:id", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const inv = await run(c, (s) => getInvoice(s, c.req.param("id")));
    return inv ? c.json(inv) : c.json({ error: "That invoice import doesn't exist." }, 404);
  });
  app.get("/invoices/:id/file", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const f = await run(c, (s) => invoiceFile(s, c.req.param("id")));
    if (!f) return c.json({ error: "No file is kept for that import." }, 404);
    c.header("Content-Type", f.mime || "application/octet-stream");
    c.header("Content-Disposition", `attachment; filename="${f.filename.replace(/[^\w. -]/g, "_")}"`);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "private, no-store");
    return c.body(f.data as Uint8Array<ArrayBuffer>);
  });
}
