import type { Access } from "@foodcost/auth";
import type { Context, Hono } from "hono";
import { withCompany, type ChangeContext, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import {
  barcodeServices,
  getBarcodeServices,
  lookupBarcode,
  setBarcodeServices,
  testBarcodeService,
  type ServiceInput,
} from "@foodcost/importer";
import {
  addBarcode,
  cleanCode,
  createIngredient,
  deleteBarcode,
  findBarcode,
  getScaleLabels,
  InputError,
  labelOf,
  listBarcodes,
  setScaleLabels,
  updateBarcode,
  type IngredientInput,
} from "@foodcost/kitchen";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member } };
interface Helpers {
  allowed: (c: Context<Env>, resource: "price" | "stock" | "settings" | "recipe", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
  changeContext: (c: Context<Env>) => ChangeContext;
}

/**
 * Barcodes under /api/kitchen/barcodes: codes on ingredients, scanning (a
 * known code names its ingredient; an unknown one is looked up in the
 * barcode services), and the services' settings. Services are asked after
 * the company transaction, never inside it.
 */
export function barcodeRoutes(app: Hono<Env>, db: Db, sealer: Sealer | null, h: Helpers) {
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  const scans = (c: Context<Env>) => h.allowed(c, "stock", "count") || h.allowed(c, "price", "write");

  app.get("/barcodes", async (c) => {
    if (!h.allowed(c, "recipe", "read")) return h.refuse(c);
    const ingredientId = c.req.query("ingredientId");
    return c.json(await run(c, (s) => listBarcodes(s, ingredientId ? { ingredientId } : {})));
  });
  /** Links a code (or a new in-store code) to an ingredient; `create` makes the ingredient first, from a looked-up product. */
  app.post("/barcodes", async (c) => {
    if (!h.allowed(c, "price", "write")) return h.refuse(c);
    const input = await h.body<{
      ingredientId?: string;
      code?: string | null;
      label?: string | null;
      packId?: string | null;
      vendorId?: string | null;
      create?: IngredientInput;
    }>(c);
    const ctx = h.changeContext(c);
    const out = await run(c, async (s) => {
      let ingredientId = input.ingredientId ?? "";
      if (input.create) {
        if (input.code) cleanCode(input.code);
        const taken = input.code ? await findBarcode(s, input.code) : null;
        if (taken)
          throw new InputError(`That barcode already belongs to ${taken.ingredient}.`, "code", {
            key: "That barcode already belongs to {{ingredient}}.",
            values: { ingredient: taken.ingredient },
          });
        ingredientId = await createIngredient(s, ctx, input.create);
      }
      if (!ingredientId) throw new InputError("Choose an ingredient.", "ingredientId");
      return addBarcode(s, ctx, {
        ingredientId,
        code: input.code ?? null,
        label: input.label ?? null,
        packId: input.packId,
        vendorId: input.vendorId,
      });
    });
    return c.json({ ...out.barcode, batchId: ctx.batchId }, out.created ? 201 : 200);
  });
  app.delete("/barcodes/:id", async (c) => {
    if (!h.allowed(c, "price", "write")) return h.refuse(c);
    const ctx = h.changeContext(c);
    await run(c, (s) => deleteBarcode(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });

  /** A scanned code: the ingredient it belongs to, or what the barcode services know about it. */
  app.get("/barcodes/lookup", async (c) => {
    if (!scans(c)) return h.refuse(c);
    const code = cleanCode(c.req.query("code"));
    const { known, services, label } = await run(c, async (s) => {
      const exact = await findBarcode(s, code);
      // A label from the business's own scale: the product part names the ingredient, the rest is the weight.
      const parsed = exact ? null : labelOf(await getScaleLabels(s), code);
      return {
        known: exact ?? (parsed ? await findBarcode(s, parsed.key) : null),
        label: exact ? null : parsed,
        services: await barcodeServices(s, sealer),
      };
    });
    if (known) return c.json({ code, known: true, barcode: known, ...(label ? { grams: label.grams } : {}) });
    const r = await lookupBarcode(services, code, { companyId: c.get("member").companyId });
    return c.json({ known: false, ...r });
  });

  /** How the business's label scale writes its codes (ADR 0041); anyone who scans may read it, `settings write` changes it. */
  app.get("/barcodes/scale-labels", async (c) => {
    if (!scans(c)) return h.refuse(c);
    return c.json({ ...(await run(c, getScaleLabels)), editable: h.allowed(c, "settings", "write") });
  });
  app.put("/barcodes/scale-labels", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ enabled?: boolean; valueDigits?: number }>(c);
    return c.json({ ...(await run(c, (s) => setScaleLabels(s, input))), editable: true });
  });

  app.get("/barcodes/services", async (c) => {
    if (!scans(c)) return h.refuse(c);
    const list = await run(c, getBarcodeServices);
    const editable = h.allowed(c, "settings", "write");
    return c.json({ services: editable ? list : list.filter((x) => x.enabled).map((x) => ({ id: x.id, name: x.name })), editable });
  });
  app.put("/barcodes/services", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ services: ServiceInput[] }>(c);
    return c.json({ services: await run(c, (s) => setBarcodeServices(s, sealer, input.services)), editable: true });
  });
  /** Tries one service, with unsaved values if sent, so an admin can check a key before saving it. */
  app.post("/barcodes/services/:id/test", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<Omit<ServiceInput, "id">>(c);
    const id = c.req.param("id");
    const list = await run(c, (s) => barcodeServices(s, sealer, { ...input, id }));
    return c.json(await testBarcodeService(list.find((x) => x.id === id)!));
  });
  // After the services routes: `/barcodes/services` must not be read as a code's id.
  /** Says which pack a code is on and whose it is (or changes its label). */
  app.put("/barcodes/:id", async (c) => {
    if (!h.allowed(c, "price", "write")) return h.refuse(c);
    const input = await h.body<{ packId?: string | null; vendorId?: string | null; label?: string | null }>(c);
    const ctx = h.changeContext(c);
    const barcode = await run(c, (s) => updateBarcode(s, ctx, c.req.param("id"), input));
    return c.json({ ...barcode, batchId: ctx.batchId });
  });
}
