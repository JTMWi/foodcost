import { randomInt } from "node:crypto";
import { createRow, deleteRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Barcodes on ingredients, ported from the old app's inventory. A scanner
 * may drop or add the leading zero of a UPC-A or EAN-13, so a code is found
 * by its variants too. In-store codes the app makes are EAN-13 in the range
 * starting with 2, which shops keep for their own use, so they never clash
 * with product codes.
 */
const CODE = /^[A-Za-z0-9._-]{3,40}$/;

export interface BarcodeView {
  id: string;
  code: string;
  ingredientId: string;
  ingredient: string;
  label: string | null;
  internal: boolean;
}

export function cleanCode(raw: unknown): string {
  const code = String(raw ?? "").trim();
  if (!CODE.test(code)) throw new InputError("A barcode is 3 to 40 letters, digits, dots, dashes or underscores.", "code");
  return code;
}

export function ean13(body12: string): string {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(body12[i]) * (i % 2 ? 3 : 1);
  return body12 + String((10 - (s % 10)) % 10);
}

export function codeVariants(code: string): string[] {
  const v = [code];
  if (/^\d+$/.test(code)) {
    const core = code.replace(/^0+/, "");
    for (const n of [8, 12, 13, 14])
      if (core.length && core.length <= n) {
        const x = core.padStart(n, "0");
        if (!v.includes(x)) v.push(x);
      }
  }
  return v;
}

const view = (r: {
  id: string;
  code: string;
  ingredient_id: string;
  name: string;
  label: string | null;
  internal: number;
}): BarcodeView => ({
  id: r.id,
  code: r.code,
  ingredientId: r.ingredient_id,
  ingredient: r.name,
  label: r.label,
  internal: r.internal === 1,
});

function query(scope: CompanyScope) {
  return scope
    .selectFrom("barcodes")
    .innerJoin("ingredients", "ingredients.id", "barcodes.ingredient_id")
    .select(["barcodes.id", "barcodes.code", "barcodes.ingredient_id", "ingredients.name", "barcodes.label", "barcodes.internal"]);
}

export async function listBarcodes(scope: CompanyScope, opts: { ingredientId?: string } = {}): Promise<BarcodeView[]> {
  let q = query(scope);
  if (opts.ingredientId) q = q.where("barcodes.ingredient_id", "=", opts.ingredientId);
  return (await q.orderBy("barcodes.code").execute()).map(view);
}

/** The ingredient a scanned code belongs to, or null. */
export async function findBarcode(scope: CompanyScope, raw: string): Promise<BarcodeView | null> {
  const r = await query(scope)
    .where("barcodes.code", "in", codeVariants(cleanCode(raw)))
    .orderBy("barcodes.code")
    .executeTakeFirst();
  return r ? view(r) : null;
}

/** Links a code to an ingredient; without a code, makes a new in-store one. Linking a code it already has changes nothing. */
export async function addBarcode(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { ingredientId: string; code?: string | null; label?: string | null },
): Promise<{ barcode: BarcodeView; created: boolean }> {
  const ing = await scope.selectFrom("ingredients").select(["id", "name"]).where("id", "=", input.ingredientId).executeTakeFirst();
  if (!ing) throw new InputError("That ingredient no longer exists.", "ingredientId");
  const generate = input.code == null || String(input.code).trim() === "";
  let code = generate ? "" : cleanCode(input.code);
  if (generate) {
    for (let i = 0; i < 50 && !code; i++) {
      const c = ean13(`2${String(randomInt(0, 1e11)).padStart(11, "0")}`);
      if (!(await scope.selectFrom("barcodes").select("id").where("code", "=", c).executeTakeFirst())) code = c;
    }
    if (!code) throw new Error("Couldn't make a free in-store barcode.");
  } else {
    const known = await findBarcode(scope, code);
    if (known && known.ingredientId !== ing.id)
      throw new InputError(`That barcode already belongs to ${known.ingredient}.`, "code", {
        key: "That barcode already belongs to {{ingredient}}.",
        values: { ingredient: known.ingredient },
      });
    if (known) return { barcode: known, created: false };
  }
  const label = input.label ? String(input.label).trim().slice(0, 80) || null : null;
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "barcodes",
    { id, code, ingredient_id: ing.id, label, internal: generate ? 1 : 0, created_at: ctx.now ?? Date.now() },
    `Barcode ${code} for ${ing.name}`,
  );
  return { barcode: { id, code, ingredientId: ing.id, ingredient: ing.name, label, internal: generate }, created: true };
}

export async function deleteBarcode(scope: CompanyScope, ctx: ChangeContext, id: string) {
  const r = await query(scope).where("barcodes.id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That barcode was already removed.");
  await deleteRow(scope, ctx, "barcodes", id, `Barcode ${r.code} for ${r.name}`);
}
