import { recordUsage } from "@foodcost/stock";
import type { ChangeContext, CompanyScope, Sealer } from "@foodcost/db";
import { isUnit, unitPrice, type Pack } from "@foodcost/costing";
import {
  ConflictError,
  createIngredient,
  createVendor,
  InputError,
  nameKey,
  priceChangeImpact,
  updateIngredient,
  type Impact,
  type PriceChangeIn,
} from "@foodcost/kitchen";
import { AI_PROVIDERS, readWithAi, type AiConfig, type AiProvider } from "./invoice-ai.ts";
import { packFor, type InvoiceLine, type ReadResult, type ReaderId, type ReaderTools } from "./invoice-read.ts";
import { match, newName, type Named } from "./match.ts";
import { recognizeText } from "./ocr.ts";

/**
 * Invoice and delivery-note import: read a supplier's document, match its
 * lines to the price list, let a person check them, then update the prices
 * (one history batch) and show what that does to every recipe and dish.
 * Ported from legacy/invoice.js. Files are read outside the company
 * transaction (Tesseract is slow; the AI reader is another host); everything
 * else runs inside it.
 */
export const INVOICE_MAX_BYTES = 12 * 1024 * 1024;
export const INVOICE_STAGE_MS = 24 * 3600 * 1000;
const MAX_LINES = 400;
const KEY = "invoice.readers";
const MODEL_NAME = /^[A-Za-z0-9._:-]+$/;
const sealContext = (companyId: string) => `company_settings.value:${companyId}:${KEY}`;
const clean = (s: unknown, max = 200) =>
  String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const key = (s: unknown) => clean(s, 400).toLowerCase();
const cents = (euros: number | null) => (euros == null ? null : Math.round(euros * 100));

/* ---------------- reader settings ---------------- */
interface Raw {
  ocr: boolean;
  ai: { provider: AiProvider | ""; model: string; key: string; hint: string };
}
async function readRaw(scope: CompanyScope): Promise<Raw> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  let j: Partial<Raw> = {};
  try {
    j = row ? JSON.parse(row.value) : {};
  } catch {
    /* start over */
  }
  const provider = j.ai?.provider && Object.hasOwn(AI_PROVIDERS, j.ai.provider) ? j.ai.provider : "";
  return {
    ocr: j.ocr === true,
    ai: { provider, model: clean(j.ai?.model, 80), key: String(j.ai?.key ?? ""), hint: clean(j.ai?.hint, 12) },
  };
}
const ocrFromEnv = () => process.env.FOODCOST_OCR?.trim() === "tesseract";

export interface ReaderView {
  id: ReaderId;
  name: string;
  available: boolean;
  note: string;
}
export interface InvoiceSettings {
  ocr: { enabled: boolean; fromEnvironment: boolean };
  ai: {
    provider: AiProvider | "";
    model: string;
    keySet: boolean;
    keyHint: string;
    providers: { id: AiProvider; name: string; defaultModel: string; pdf: boolean }[];
  };
  readers: ReaderView[];
}

function readersOf(s: Raw): ReaderView[] {
  const ocr = s.ocr || ocrFromEnv();
  const ai = s.ai.provider && s.ai.key ? AI_PROVIDERS[s.ai.provider] : null;
  return [
    { id: "builtin", name: "Built-in reader", available: true, note: "CSV, Excel and PDFs that contain text. Nothing leaves this server." },
    {
      id: "tesseract",
      name: "Tesseract (text recognition)",
      available: ocr,
      note: ocr
        ? "Photos and scanned PDFs, read on this server. Nothing leaves it."
        : "Switched off. An admin can switch it on in the invoice reader settings.",
    },
    {
      id: "ai",
      name: "AI reader",
      available: !!ai,
      note: ai
        ? `Photos and PDFs, read by ${ai.name}. The file is sent to them.`
        : "Needs an API key from an admin (invoice reader settings).",
    },
  ];
}

export async function getInvoiceSettings(scope: CompanyScope): Promise<InvoiceSettings> {
  const s = await readRaw(scope);
  return {
    ocr: { enabled: s.ocr || ocrFromEnv(), fromEnvironment: ocrFromEnv() },
    ai: {
      provider: s.ai.provider,
      model: s.ai.model,
      keySet: !!s.ai.key,
      keyHint: s.ai.hint,
      providers: (Object.keys(AI_PROVIDERS) as AiProvider[]).map((id) => ({
        id,
        name: AI_PROVIDERS[id].name,
        defaultModel: AI_PROVIDERS[id].model,
        pdf: AI_PROVIDERS[id].pdf,
      })),
    },
    readers: readersOf(s),
  };
}

/** `ai.key`: undefined keeps the saved one, "" removes it. `ai.clear` forgets provider, model and key. */
export async function setInvoiceSettings(
  scope: CompanyScope,
  sealer: Sealer | null,
  input: { ocr?: unknown; ai?: { provider?: unknown; model?: unknown; key?: unknown; clear?: unknown } },
): Promise<InvoiceSettings> {
  const s = await readRaw(scope);
  if (input.ocr !== undefined) {
    if (typeof input.ocr !== "boolean") throw new InputError("Choose on or off.", "ocr");
    s.ocr = input.ocr;
  }
  if (input.ai !== undefined) {
    if (!input.ai || typeof input.ai !== "object") throw new InputError("The AI reader settings are missing.", "ai");
    if (input.ai.clear === true) s.ai = { provider: "", model: "", key: "", hint: "" };
    else {
      if (input.ai.provider !== undefined) {
        const p = String(input.ai.provider ?? "");
        if (p && !Object.hasOwn(AI_PROVIDERS, p)) throw new InputError("Choose Anthropic or OpenAI.", "ai.provider");
        // A saved key was given for one company: it never follows a change to the other.
        if (p !== s.ai.provider) Object.assign(s.ai, { key: "", hint: "" });
        s.ai.provider = p as AiProvider | "";
      }
      if (input.ai.model !== undefined) {
        const m = clean(input.ai.model, 80);
        if (m && !MODEL_NAME.test(m)) throw new InputError("A model name has only letters, digits, dots, dashes and colons.", "ai.model");
        s.ai.model = m;
      }
      if (input.ai.key !== undefined) {
        const k = String(input.ai.key ?? "").trim();
        if (/\s/.test(k) || k.length > 400) throw new InputError("That doesn't look like an API key.", "ai.key");
        if (k && !sealer)
          throw new InputError(
            "The server has no FOODCOST_SEAL_KEY, so it can't store the key safely. Ask whoever runs the server to set it.",
            "ai.key",
          );
        s.ai.key = k ? sealer!.seal(k, sealContext(scope.companyId)) : "";
        s.ai.hint = k ? `••••${k.slice(-4)}` : "";
      }
    }
  }
  const v = JSON.stringify(s);
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key: KEY, value: v, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: v, updated_at: now }))
    .execute();
  return getInvoiceSettings(scope);
}

/**
 * Read inside the company transaction: what `testAiKey` (called after it, the
 * provider is another host) should try. What the form holds wins over what is
 * saved, so a key can be tried before it is kept; a saved key is only used for
 * the provider it was saved for.
 */
export async function aiTestConfig(
  scope: CompanyScope,
  sealer: Sealer | null,
  input: { provider?: unknown; model?: unknown; key?: unknown },
): Promise<AiConfig> {
  const s = await readRaw(scope);
  const provider = input.provider === undefined || input.provider === null ? s.ai.provider : String(input.provider);
  if (!provider || !Object.hasOwn(AI_PROVIDERS, provider)) throw new InputError("Choose Anthropic or OpenAI first.", "ai.provider");
  const model = input.model === undefined || input.model === null ? (provider === s.ai.provider ? s.ai.model : "") : clean(input.model, 80);
  if (model && !MODEL_NAME.test(model)) throw new InputError("A model name has only letters, digits, dots, dashes and colons.", "ai.model");
  const typed = String(input.key ?? "").trim();
  if (/\s/.test(typed) || typed.length > 400) throw new InputError("That doesn't look like an API key.", "ai.key");
  let key = typed;
  if (!key) {
    if (!s.ai.key || provider !== s.ai.provider)
      throw new InputError(`Type the API key from ${AI_PROVIDERS[provider as AiProvider].name} first.`, "ai.key", {
        key: "Type the API key from {{name}} first.",
        values: { name: AI_PROVIDERS[provider as AiProvider].name },
      });
    key = sealer ? sealer.open(s.ai.key, sealContext(scope.companyId)) : "";
    if (!key) throw new InputError("The saved AI key can't be opened on this server. Type it again and save.", "ai.key");
  }
  return { provider: provider as AiProvider, model, key };
}

/**
 * Read inside the company transaction: what `readInvoiceFile` needs to use the
 * chosen reader. Refuses a reader that isn't set up, with what to do instead.
 */
export async function readerTools(scope: CompanyScope, sealer: Sealer | null, reader: ReaderId): Promise<ReaderTools> {
  const s = await readRaw(scope);
  const view = readersOf(s).find((r) => r.id === reader);
  if (!view) throw new InputError("Choose the built-in reader, Tesseract or the AI reader.", "reader");
  if (!view.available) {
    throw new InputError(
      reader === "tesseract"
        ? "Tesseract isn't switched on. An admin can switch it on in the invoice reader settings."
        : "The AI reader needs an API key. An admin can add one in the invoice reader settings.",
      "reader",
    );
  }
  const tools: ReaderTools = {};
  if (reader === "tesseract") tools.ocr = recognizeText;
  if (reader === "ai") {
    const keyText = sealer ? sealer.open(s.ai.key, sealContext(scope.companyId)) : "";
    if (!keyText) throw new InputError("The saved AI key can't be opened on this server. An admin can save it again.", "reader");
    const cfg: AiConfig = { provider: s.ai.provider as AiProvider, model: s.ai.model, key: keyText };
    tools.ai = (bytes, file) => readWithAi(cfg, bytes, file);
  }
  return tools;
}

/**
 * Read inside the company transaction: the Anthropic key the business saved for the invoice reader, for the one other thing that sends
 * pictures out, drawing a room from photos (`readRoomPhotos`). Refuses, with what to do, when there is none or it is another provider's.
 */
export async function photoReaderConfig(scope: CompanyScope, sealer: Sealer | null): Promise<AiConfig> {
  const s = await readRaw(scope);
  if (s.ai.provider !== "anthropic" || !s.ai.key) {
    throw new InputError(
      "Drawing from photos needs an Anthropic API key. An owner or admin can save one in the invoice reader settings, where the AI reader is set up.",
      "key",
    );
  }
  const key = sealer ? sealer.open(s.ai.key, sealContext(scope.companyId)) : "";
  if (!key) throw new InputError("The saved AI key can't be opened on this server. An admin can save it again.", "key");
  return { provider: "anthropic", model: s.ai.model, key };
}

/* ---------------- matching ---------------- */
const SIZE = /\b\d+(?:[.,]\d+)?\s*(?:x\s*\d+(?:[.,]\d+)?\s*)?(?:kg|gr?|l|ml|cl|dl|oz|lbs?|pcs?|st|stuks?)\b/gi;
const cleanDesc = (d: string) =>
  clean(
    String(d)
      .replace(SIZE, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b\d+\b/g, " ")
      .replace(/[,;:/*]+/g, " "),
  );

export interface PackView {
  priceCents: number;
  packQty: number;
  packUnit: string;
  unitPrice: { cents: number; per: "kg" | "l" | "each" } | null;
}
export interface MatchedLine {
  i: number;
  raw: string;
  description: string;
  sku: string;
  quantity: number | null;
  quantityUnit: string;
  invoiceUnitPriceCents: number;
  /** The printed price before the line's discount; null when the invoice has none. */
  invoiceListPriceCents: number | null;
  invoiceTotalCents: number | null;
  match: {
    via: "sku" | "memory" | "name" | "none";
    ingredientId: string | null;
    ingredient: string;
    score: number;
    candidates: { id: string; name: string; score: number }[];
  };
  /** For a new ingredient. */
  suggestedName: string;
  create: boolean;
  old: PackView | null;
  new: { priceCents: number; packQty: number; packUnit: string; from: string; assumed: boolean };
}

const packView = (p: Pack | null): PackView | null =>
  p ? { priceCents: p.priceCents, packQty: p.packQty, packUnit: p.packUnit, unitPrice: unitPrice(p) } : null;
type IngredientRow = {
  id: string;
  name: string;
  sku: string | null;
  pack_price_cents: number | null;
  pack_qty: number | null;
  pack_unit: string | null;
};
const packOf = (r: IngredientRow): Pack | null =>
  r.pack_price_cents != null && r.pack_qty && r.pack_unit
    ? { priceCents: r.pack_price_cents, packQty: r.pack_qty, packUnit: r.pack_unit }
    : null;

export async function matchInvoiceLines(scope: CompanyScope, lines: InvoiceLine[], vendorName: string): Promise<MatchedLine[]> {
  const ings = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "sku", "pack_price_cents", "pack_qty", "pack_unit"])
    .where("archived_at", "is", null)
    .where("kind", "!=", "prep")
    .execute();
  const byId = new Map(ings.map((i) => [i.id, i]));
  const bySku = new Map<string, IngredientRow>();
  for (const i of ings) if (i.sku) bySku.set(key(i.sku), i);
  const vk = key(vendorName);
  const memory = new Map<string, string>();
  for (const m of await scope
    .selectFrom("invoice_matches")
    .select(["vendor_key", "description_key", "ingredient_id"])
    .where("vendor_key", "in", [...new Set([vk, ""])])
    .execute()) {
    if (m.vendor_key === vk || !memory.has(m.description_key)) memory.set(m.description_key, m.ingredient_id);
  }
  const names: Named[] = ings.map((i) => ({ id: i.id, name: i.name, kind: "ingredient" }));
  return lines.slice(0, MAX_LINES).map((l, i) => {
    let via: MatchedLine["match"]["via"] = "none";
    let found: IngredientRow | null = null;
    let candidates: { id: string; name: string; score: number }[];
    let score = 0;
    if (l.sku && bySku.has(key(l.sku))) {
      found = bySku.get(key(l.sku))!;
      via = "sku";
    }
    if (!found) {
      const id = memory.get(key(l.description));
      if (id && byId.has(id)) {
        found = byId.get(id)!;
        via = "memory";
      }
    }
    const cd = cleanDesc(l.description) || l.description;
    if (!found) {
      const m = match(cd, names);
      candidates = m.candidates.map((c) => ({ id: c.id, name: c.name, score: c.score }));
      if (m.pick) {
        found = byId.get(m.pick.id) ?? null;
        via = found ? "name" : "none";
        score = m.score;
      }
    } else candidates = [{ id: found.id, name: found.name, score: 1 }];
    const before = found ? packOf(found) : null;
    const pk = packFor(l, before ? { packQty: before.packQty, packUnit: before.packUnit } : null);
    return {
      i,
      raw: l.raw,
      description: l.description,
      sku: l.sku || "",
      quantity: l.qty,
      quantityUnit: l.qtyUnit || "",
      invoiceUnitPriceCents: cents(l.unitPrice)!,
      invoiceListPriceCents: l.listPrice ? cents(l.listPrice) : null,
      invoiceTotalCents: cents(l.total),
      match: { via, ingredientId: found?.id ?? null, ingredient: found?.name ?? "", score, candidates },
      suggestedName: found ? found.name : newName(cd),
      create: !found,
      old: packView(before),
      new: {
        priceCents: Math.round(pk.price * 100),
        packQty: Math.round(pk.packQty * 10_000) / 10_000,
        packUnit: pk.packUnit,
        from: pk.from,
        assumed: !!pk.assumed,
      },
    };
  });
}

/* ---------------- preview ---------------- */
export interface InvoicePreview {
  id: string;
  file: { name: string; mime: string; size: number };
  reader: ReaderId;
  vendor: { id: string | null; name: string };
  date: string;
  number: string;
  lines: MatchedLine[];
  warnings: string[];
  /** Ingredients that more than one line matched. */
  duplicates: string[];
  /** An invoice already applied that looks like this one (same supplier and number, or the same file): applying again needs a yes. */
  earlier: { id: string; appliedAt: number } | null;
}

/**
 * An applied invoice that this one repeats: the same supplier and invoice number, or (with no number) the same supplier,
 * file name and size. Looked at again when applying, so a second preview of the same file can't be applied without a yes.
 */
export async function findEarlier(
  scope: CompanyScope,
  me: { id: string; vendorId: string | null; vendorName: string; number: string; filename: string; size: number },
): Promise<{ id: string; appliedAt: number } | null> {
  const rows = await scope
    .selectFrom("invoices")
    .select(["id", "vendor_id", "vendor_name", "invoice_number", "filename", "size", "applied_at"])
    .where("applied_at", "is not", null)
    .where("id", "!=", me.id)
    .orderBy("applied_at", "desc")
    .execute();
  const same = (r: (typeof rows)[number]) =>
    me.vendorId && r.vendor_id ? r.vendor_id === me.vendorId : nameKey(r.vendor_name) === nameKey(me.vendorName);
  const hit = rows.find(
    (r) =>
      same(r) &&
      (me.number ? r.invoice_number === me.number : !r.invoice_number && r.filename === me.filename && Number(r.size) === me.size),
  );
  return hit ? { id: hit.id, appliedAt: Number(hit.applied_at) } : null;
}

export const cleanFilename = (s: unknown) => clean(s || "invoice", 120).replace(/[\\/:*?"<>|\0-\x1f]+/g, "_") || "invoice";

/** Stores what was read (nothing in the price list changes) and removes reads older than a day that were never applied. */
/** A charge line as it is kept with the invoice: what it says and what it cost (the line total, else quantity times price). */
export interface InvoiceCharge {
  description: string;
  cents: number;
}
export function chargesOf(lines: InvoiceLine[]): InvoiceCharge[] {
  return lines
    .map((l) => ({
      description: clean(l.description, 120),
      cents: Math.round((l.total ?? (l.qty ?? 1) * l.unitPrice) * 100),
    }))
    .filter((c) => Number.isFinite(c.cents) && c.cents > 0 && c.cents <= 100_000_000)
    .slice(0, 50);
}

export async function saveInvoicePreview(
  scope: CompanyScope,
  input: {
    bytes: Uint8Array;
    read: ReadResult;
    filename: string;
    vendorId?: string | null;
    vendorName?: string;
    userId: string | null;
    now?: number;
  },
): Promise<InvoicePreview> {
  const now = input.now ?? Date.now();
  await sweepInvoices(scope, now);
  let vendor: { id: string | null; name: string } = { id: null, name: clean(input.vendorName || input.read.vendor, 80) };
  if (input.vendorId) {
    const v = await scope.selectFrom("vendors").select(["id", "name"]).where("id", "=", input.vendorId).executeTakeFirst();
    if (!v) throw new InputError("That vendor no longer exists. Reload and try again.", "vendorId");
    vendor = { id: v.id, name: v.name };
  } else if (vendor.name) {
    const v = (await scope.selectFrom("vendors").select(["id", "name"]).where("archived_at", "is", null).execute()).find(
      (x) => nameKey(x.name) === nameKey(vendor.name),
    );
    if (v) vendor = { id: v.id, name: v.name };
  }
  const lines = await matchInvoiceLines(scope, input.read.lines, vendor.name);
  const id = crypto.randomUUID();
  const filename = cleanFilename(input.filename);
  await scope
    .insertInto("invoices", {
      id,
      created_at: now,
      created_by: input.userId,
      vendor_id: vendor.id,
      vendor_name: vendor.name,
      filename,
      mime: input.read.mime,
      size: input.bytes.byteLength,
      reader: input.read.used,
      data: input.bytes,
      invoice_number: clean(input.read.number, 40),
      invoice_date: input.read.date,
      lines: JSON.stringify(lines),
      charges: JSON.stringify(chargesOf(input.read.charges ?? [])),
      applied_at: null,
      applied_by: null,
      batch_id: null,
      result: null,
    })
    .execute();
  const count = new Map<string, number>();
  for (const l of lines) if (l.match.ingredient) count.set(l.match.ingredient, (count.get(l.match.ingredient) ?? 0) + 1);
  const number = clean(input.read.number, 40);
  const earlier = await findEarlier(scope, {
    id,
    vendorId: vendor.id,
    vendorName: vendor.name,
    number,
    filename,
    size: input.bytes.byteLength,
  });
  return {
    id,
    earlier,
    file: { name: filename, mime: input.read.mime, size: input.bytes.byteLength },
    reader: input.read.used,
    vendor,
    date: input.read.date,
    number: clean(input.read.number, 40),
    lines,
    warnings: input.read.warnings,
    duplicates: [...count].filter(([, n]) => n > 1).map(([k]) => k),
  };
}

export async function sweepInvoices(scope: CompanyScope, now = Date.now()) {
  const r = await scope
    .deleteFrom("invoices")
    .where("applied_at", "is", null)
    .where("created_at", "<", now - INVOICE_STAGE_MS)
    .executeTakeFirst();
  return Number(r.numDeletedRows ?? 0);
}

/* ---------------- apply ---------------- */
export interface ApplyLine {
  skip?: boolean;
  ingredientId?: string | null;
  name?: string;
  create?: boolean;
  /** Leave this ingredient's price as it is: the line only puts what came in into stock (it needs `ingredientId` and `received`). */
  keepPrice?: boolean;
  priceCents?: number;
  packQty?: number;
  packUnit?: string;
  sku?: string;
  description?: string;
  /** What came in, to put into stock when the input says `toStock`. */
  received?: { qty: number; unit: string } | null;
}
export interface ApplyInput {
  id: string;
  vendorId?: string | null;
  vendorName?: string;
  lines: ApplyLine[];
  dryRun?: boolean;
  toStock?: boolean;
  siteId?: string | null;
  /** Yes, this is the same invoice again (or one that only looks like it). */
  again?: boolean;
}
interface Checked {
  ingredientId: string | null;
  name: string;
  create: boolean;
  /** Null for a line that leaves the price alone and only goes into stock. */
  pack: Pack | null;
  sku: string;
  description: string;
  received: { qty: number; unit: string } | null;
}

function checkLines(lines: unknown, toStock: boolean): Checked[] {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES)
    throw new InputError(`Send from 1 to ${MAX_LINES} lines.`, "lines", {
      key: "Send from 1 to {{MAX_LINES}} lines.",
      values: { MAX_LINES },
    });
  const out: Checked[] = [];
  lines.forEach((raw: unknown, i) => {
    if (!raw || typeof raw !== "object")
      throw new InputError(`Line ${i + 1} is missing.`, `lines.${i}`, { key: "Line {{v1}} is missing.", values: { v1: i + 1 } });
    const l = raw as ApplyLine;
    if (l.skip === true) return;
    const keepPrice = l.keepPrice === true;
    // A line that changes no price and brings nothing in has nothing to do.
    if (keepPrice && (!toStock || l.received == null)) return;
    if (keepPrice && !l.ingredientId)
      throw new InputError(
        `Line ${i + 1}: a new ingredient needs its price. Update the price too, or pick an ingredient from the list.`,
        `lines.${i}.ingredientId`,
        {
          key: "Line {{v1}}: a new ingredient needs its price. Update the price too, or pick an ingredient from the list.",
          values: { v1: i + 1 },
        },
      );
    let pack: Pack | null = null;
    if (!keepPrice) {
      const price = Number(l.priceCents);
      const qty = Number(l.packQty);
      if (!Number.isInteger(price) || price <= 0 || price > 100_000_000)
        throw new InputError(`Line ${i + 1}: enter a price above 0.`, `lines.${i}.priceCents`, {
          key: "Line {{v1}}: enter a price above 0.",
          values: { v1: i + 1 },
        });
      if (!(qty > 0 && qty < 1_000_000))
        throw new InputError(`Line ${i + 1}: enter how much is in the pack, more than 0.`, `lines.${i}.packQty`, {
          key: "Line {{v1}}: enter how much is in the pack, more than 0.",
          values: { v1: i + 1 },
        });
      if (!isUnit(l.packUnit))
        throw new InputError(`Line ${i + 1}: choose a unit from the list.`, `lines.${i}.packUnit`, {
          key: "Line {{v1}}: choose a unit from the list.",
          values: { v1: i + 1 },
        });
      pack = { priceCents: price, packQty: qty, packUnit: l.packUnit };
    }
    const name = clean(l.name, 120);
    if (!l.ingredientId && !name)
      throw new InputError(`Line ${i + 1}: choose an ingredient, or name the new one.`, `lines.${i}.name`, {
        key: "Line {{v1}}: choose an ingredient, or name the new one.",
        values: { v1: i + 1 },
      });
    let received: Checked["received"] = null;
    if (l.received != null) {
      const rq = Number(l.received.qty);
      if (!(rq > 0 && rq < 1_000_000))
        throw new InputError(`Line ${i + 1}: enter how much came in, more than 0.`, `lines.${i}.received`, {
          key: "Line {{v1}}: enter how much came in, more than 0.",
          values: { v1: i + 1 },
        });
      if (!isUnit(l.received.unit))
        throw new InputError(`Line ${i + 1}: choose a unit for what came in.`, `lines.${i}.received`, {
          key: "Line {{v1}}: choose a unit for what came in.",
          values: { v1: i + 1 },
        });
      received = { qty: rq, unit: l.received.unit };
    }
    out.push({
      ingredientId: l.ingredientId ? String(l.ingredientId) : null,
      name,
      create: l.create === true,
      pack,
      sku: clean(l.sku, 60),
      description: clean(l.description, 200),
      received,
    });
  });
  if (!out.length) throw new InputError("Every line is skipped, so there is nothing to update.", "lines");
  return out;
}

export interface ApplyResult extends Impact {
  invoiceId: string;
  dryRun: boolean;
  appliedAt: number | null;
  batchId: string | null;
  /** With `toStock`: what went into stock, and what didn't (not kept track of, or a unit that doesn't fit). */
  stock?: {
    received: { ingredientId: string; name: string; qty: number; unit: string }[];
    skipped: { ingredientId: string; name: string; reason: string }[];
  };
}

/**
 * Checks the lines a person reviewed, works out the effect on recipes and
 * dishes, and (unless `dryRun`) writes the new prices through history in one
 * batch, sets the vendor, remembers what each wording meant and keeps the
 * outcome with the invoice.
 */
export async function applyInvoice(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: ApplyInput,
  opts: { pricesIncludeTax: boolean },
): Promise<ApplyResult> {
  const row = await scope
    .selectFrom("invoices")
    .select(["id", "applied_at", "vendor_id", "vendor_name", "invoice_number", "filename", "size"])
    .where("id", "=", String(input.id ?? ""))
    .executeTakeFirst();
  if (!row) throw new InputError("That invoice reading has expired. Read the invoice again.", "id");
  if (row.applied_at != null && !input.dryRun) throw new ConflictError("This invoice was already applied.");
  if (!input.dryRun && input.again !== true) {
    const twin = await findEarlier(scope, {
      id: row.id,
      vendorId: row.vendor_id,
      vendorName: row.vendor_name,
      number: row.invoice_number,
      filename: row.filename,
      size: Number(row.size),
    });
    if (twin)
      throw new ConflictError(
        `An invoice like this one was already applied on ${new Date(twin.appliedAt).toISOString().slice(0, 10)}. If it is a different delivery, confirm that and apply again.`,
        undefined,
        {
          key: "An invoice like this one was already applied on {{v1}}. If it is a different delivery, confirm that and apply again.",
          values: { v1: new Date(twin.appliedAt).toISOString().slice(0, 10) },
        },
      );
  }
  const lines = checkLines(input.lines, input.toStock === true && !input.dryRun);

  let vendorId: string | null = null;
  let vendorName = "";
  if (input.vendorId) {
    const v = await scope.selectFrom("vendors").select(["id", "name"]).where("id", "=", input.vendorId).executeTakeFirst();
    if (!v) throw new InputError("That vendor no longer exists. Reload and try again.", "vendorId");
    vendorId = v.id;
    vendorName = v.name;
  } else if (clean(input.vendorName, 80)) {
    vendorName = clean(input.vendorName, 80);
    const v = (await scope.selectFrom("vendors").select(["id", "name"]).execute()).find((x) => nameKey(x.name) === nameKey(vendorName));
    if (v) {
      vendorId = v.id;
      vendorName = v.name;
    }
  }

  const ings = await scope
    .selectFrom("ingredients")
    .select(["id", "name", "name_key", "sku", "pack_price_cents", "pack_qty", "pack_unit"])
    .execute();
  const byId = new Map(ings.map((i) => [i.id, i]));
  const byKey = new Map(ings.map((i) => [i.name_key, i]));
  const groups = new Set((await scope.selectFrom("ingredient_groups").select("name_key").execute()).map((g) => g.name_key));
  const resolved: Checked[] = [];
  lines.forEach((l, i) => {
    const ing = l.ingredientId ? byId.get(l.ingredientId) : byKey.get(nameKey(l.name));
    if (l.ingredientId && !ing)
      throw new InputError(`Line ${i + 1}: that ingredient no longer exists. Reload and try again.`, `lines.${i}.ingredientId`, {
        key: "Line {{v1}}: that ingredient no longer exists. Reload and try again.",
        values: { v1: i + 1 },
      });
    if (!ing) {
      if (groups.has(nameKey(l.name)))
        throw new InputError(
          `"${l.name}" is an ingredient group, so it can't take a price. Pick one of its ingredients.`,
          `lines.${i}.name`,
          { key: '"{{name}}" is an ingredient group, so it can\'t take a price. Pick one of its ingredients.', values: { name: l.name } },
        );
      if (!l.create)
        throw new InputError(
          `"${l.name}" isn't in the price list. Mark the line as a new ingredient or pick an existing one.`,
          `lines.${i}.name`,
          {
            key: '"{{name}}" isn\'t in the price list. Mark the line as a new ingredient or pick an existing one.',
            values: { name: l.name },
          },
        );
      // Two lines naming the same new ingredient: the last price wins, as for an existing one.
      resolved.push({ ...l, ingredientId: null });
      return;
    }
    resolved.push({ ...l, ingredientId: ing.id, name: ing.name, create: false });
  });

  // One change per ingredient; a later line wins.
  type Priced = Checked & { pack: Pack };
  const last = new Map<string, Priced>();
  for (const c of resolved) if (c.pack) last.set(c.ingredientId ?? `new:${nameKey(c.name)}`, { ...c, pack: c.pack });
  const changes: PriceChangeIn[] = [...last.values()].map((c) => {
    const r = c.ingredientId ? byId.get(c.ingredientId)! : null;
    return {
      ingredientId: c.ingredientId,
      name: c.name,
      before:
        r && r.pack_price_cents != null && r.pack_qty && r.pack_unit
          ? { priceCents: r.pack_price_cents, packQty: r.pack_qty, packUnit: r.pack_unit }
          : null,
      after: c.pack,
    };
  });
  const impact = await priceChangeImpact(scope, changes, opts);
  if (input.dryRun) return { ...impact, invoiceId: row.id, dryRun: true, appliedAt: null, batchId: null };

  const now = ctx.now ?? Date.now();
  // Claim the invoice first: of two people pressing Apply at once, the second waits for the first and
  // then finds it applied, instead of writing every price twice.
  const claim = await scope
    .updateTable("invoices")
    .set({ applied_at: now, applied_by: ctx.userId, batch_id: ctx.batchId })
    .where("id", "=", row.id)
    .where("applied_at", "is", null)
    .executeTakeFirst();
  if (Number(claim.numUpdatedRows ?? 0) === 0) throw new ConflictError("This invoice was already applied.");
  const writeCtx: ChangeContext = { ...ctx, source: "import", now };
  if (!vendorId && vendorName) vendorId = await createVendor(scope, writeCtx, { name: vendorName });
  const idOf = new Map<string, string>();
  // A line that only goes into stock names an ingredient that is already here.
  for (const c of resolved) if (c.ingredientId) idOf.set(c.ingredientId, c.ingredientId);
  for (const [k, c] of last) {
    if (c.ingredientId) {
      const r = byId.get(c.ingredientId)!;
      await updateIngredient(scope, writeCtx, c.ingredientId, {
        pack: { priceCents: c.pack.priceCents, qty: c.pack.packQty, unit: c.pack.packUnit },
        ...(vendorId ? { vendorId } : {}),
        ...(c.sku && !r.sku ? { sku: c.sku } : {}),
      });
      idOf.set(k, c.ingredientId);
    } else {
      idOf.set(
        k,
        await createIngredient(scope, writeCtx, {
          name: c.name,
          vendorId,
          sku: c.sku || null,
          pack: { priceCents: c.pack.priceCents, qty: c.pack.packQty, unit: c.pack.packUnit },
        }),
      );
    }
  }
  // Remember what each wording meant, for this supplier's next invoice.
  const vk = key(vendorName);
  for (const c of resolved) {
    if (!c.description) continue;
    const ingredientId = idOf.get(c.ingredientId ?? `new:${nameKey(c.name)}`)!;
    await scope
      .insertInto("invoice_matches", {
        id: crypto.randomUUID(),
        vendor_key: vk,
        description_key: key(c.description),
        ingredient_id: ingredientId,
        updated_at: now,
      })
      .onConflict((oc) =>
        oc.columns(["company_id", "vendor_key", "description_key"]).doUpdateSet({ ingredient_id: ingredientId, updated_at: now }),
      )
      .execute();
  }
  // What this supplier charged per kg, litre or piece, for the supplier comparison.
  const prices = vendorName
    ? [...last]
        .map(([k, c]) => {
          const u = unitPrice(c.pack);
          return u
            ? {
                ingredientId: idOf.get(k)!,
                name: c.name,
                priceCents: c.pack.priceCents,
                packQty: c.pack.packQty,
                packUnit: c.pack.packUnit,
                unitCents: Math.round(u.cents * 10_000) / 10_000,
                per: u.per,
              }
            : null;
        })
        .filter((x) => !!x)
    : [];
  const forStore = {
    ...impact,
    ingredients: impact.ingredients.map((i) => (i.ingredientId ? i : { ...i, ingredientId: idOf.get(`new:${nameKey(i.name)}`) ?? null })),
  };
  // The delivery into stock: one stock.received event per line, onto each item's first location. Undoing the
  // prices later leaves these (stock that came in stays in; a count corrects it if it was wrong).
  let stock: ApplyResult["stock"];
  if (input.toStock) {
    stock = { received: [], skipped: [] };
    for (const c of resolved) {
      if (!c.received) continue;
      const ingredientId = idOf.get(c.ingredientId ?? `new:${nameKey(c.name)}`)!;
      const r = await recordUsage(scope, {
        kind: "received",
        ingredientId,
        qty: c.received.qty,
        unit: c.received.unit,
        siteId: input.siteId ?? null,
        userId: ctx.userId,
        note: `Invoice ${row.id}`,
        at: now,
      });
      for (const m of r.moves) stock.received.push({ ingredientId, name: c.name, qty: m.qty, unit: m.unit });
      for (const k of r.skipped)
        stock.skipped.push({
          ingredientId,
          name: c.name,
          reason: k.reason === "not_tracked" ? "not counted in stock" : "its unit doesn't fit the stock unit",
        });
    }
  }
  const record = {
    at: now,
    userId: ctx.userId,
    vendorId,
    vendorName,
    lines: lines.length,
    prices,
    ...forStore,
    ...(stock ? { stock } : {}),
  };
  await scope
    .updateTable("invoices")
    .set({
      applied_at: now,
      applied_by: ctx.userId,
      batch_id: ctx.batchId,
      vendor_id: vendorId,
      vendor_name: vendorName,
      result: JSON.stringify(record),
    })
    .where("id", "=", row.id)
    .execute();
  return { ...forStore, invoiceId: row.id, dryRun: false, appliedAt: now, batchId: ctx.batchId, ...(stock ? { stock } : {}) };
}

/* ---------------- history of imports ---------------- */
export interface InvoiceListItem {
  id: string;
  createdAt: number;
  appliedAt: number;
  userId: string | null;
  vendorName: string;
  filename: string;
  size: number;
  reader: string;
  number: string;
  date: string;
  lines: number;
  summary: Impact["summary"] | null;
}

export async function listInvoices(scope: CompanyScope): Promise<InvoiceListItem[]> {
  const rows = await scope
    .selectFrom("invoices")
    .select([
      "id",
      "created_at",
      "applied_at",
      "applied_by",
      "vendor_name",
      "filename",
      "size",
      "reader",
      "invoice_number",
      "invoice_date",
      "result",
    ])
    .where("applied_at", "is not", null)
    .orderBy("applied_at", "desc")
    .limit(100)
    .execute();
  return rows.map((r) => {
    let j: { lines?: number; summary?: Impact["summary"] } = {};
    try {
      j = JSON.parse(r.result ?? "{}");
    } catch {
      /* damaged */
    }
    return {
      id: r.id,
      createdAt: Number(r.created_at),
      appliedAt: Number(r.applied_at),
      userId: r.applied_by,
      vendorName: r.vendor_name,
      filename: r.filename,
      size: r.size,
      reader: r.reader,
      number: r.invoice_number,
      date: r.invoice_date,
      lines: j.lines ?? 0,
      summary: j.summary ?? null,
    };
  });
}

export async function getInvoice(scope: CompanyScope, id: string) {
  const r = await scope
    .selectFrom("invoices")
    .select(["id", "filename", "reader", "invoice_number", "invoice_date", "batch_id", "result"])
    .where("id", "=", id)
    .where("applied_at", "is not", null)
    .executeTakeFirst();
  if (!r) return null;
  return {
    id: r.id,
    filename: r.filename,
    reader: r.reader,
    number: r.invoice_number,
    date: r.invoice_date,
    batchId: r.batch_id,
    ...(JSON.parse(r.result ?? "{}") as object),
  };
}

/** The file of an applied invoice, to download. */
export async function invoiceFile(scope: CompanyScope, id: string) {
  const r = await scope
    .selectFrom("invoices")
    .select(["filename", "mime", "data"])
    .where("id", "=", id)
    .where("applied_at", "is not", null)
    .executeTakeFirst();
  return r && r.data?.byteLength ? r : null;
}

/* ---------------- supplier comparison ---------------- */
export interface SupplierPrice {
  vendorName: string;
  unitCents: number;
  priceCents: number;
  packQty: number;
  packUnit: string;
  at: number;
  invoiceId: string;
  cheapest: boolean;
}
export interface SupplierRow {
  ingredientId: string;
  ingredient: string;
  per: string;
  suppliers: SupplierPrice[];
  spreadPercent: number;
  current: { vendorName: string; unitPrice: { cents: number; per: string } | null } | null;
}

/**
 * The latest price per supplier for each ingredient, from the invoices applied
 * with a supplier name. `all` also lists ingredients that only one supplier priced.
 */
export async function supplierPrices(
  scope: CompanyScope,
  opts: { all?: boolean } = {},
): Promise<{ invoices: number; data: SupplierRow[] }> {
  const rows = await scope
    .selectFrom("invoices")
    .select(["id", "applied_at", "vendor_name", "result"])
    .where("applied_at", "is not", null)
    .orderBy("applied_at", "desc")
    .limit(1000)
    .execute();
  type P = { ingredientId: string; name: string; priceCents: number; packQty: number; packUnit: string; unitCents: number; per: string };
  const byItem = new Map<string, { name: string; per: string; sup: Map<string, Omit<SupplierPrice, "cheapest">> }>();
  let invoices = 0;
  for (const r of rows) {
    let j: { prices?: P[] };
    try {
      j = JSON.parse(r.result ?? "{}");
    } catch {
      continue;
    }
    if (!Array.isArray(j.prices) || !j.prices.length) continue;
    invoices++;
    for (const p of j.prices) {
      const m = byItem.get(p.ingredientId) ?? byItem.set(p.ingredientId, { name: p.name, per: p.per, sup: new Map() }).get(p.ingredientId)!;
      const vk = key(r.vendor_name);
      if (!m.sup.has(vk) && p.per === m.per)
        m.sup.set(vk, {
          vendorName: r.vendor_name,
          unitCents: p.unitCents,
          priceCents: p.priceCents,
          packQty: p.packQty,
          packUnit: p.packUnit,
          at: Number(r.applied_at),
          invoiceId: r.id,
        });
    }
  }
  const ids = [...byItem.keys()];
  const current = ids.length
    ? await scope
        .selectFrom("ingredients")
        .leftJoin("vendors", "vendors.id", "ingredients.vendor_id")
        .select([
          "ingredients.id",
          "ingredients.name",
          "ingredients.pack_price_cents",
          "ingredients.pack_qty",
          "ingredients.pack_unit",
          "vendors.name as vendor",
        ])
        .where("ingredients.id", "in", ids)
        .execute()
    : [];
  const cur = new Map(current.map((c) => [c.id, c]));
  const out: SupplierRow[] = [];
  for (const [id, m] of byItem) {
    const s = [...m.sup.values()].sort((x, y) => x.unitCents - y.unitCents || x.vendorName.localeCompare(y.vendorName));
    if (s.length < 2 && !opts.all) continue;
    const lo = s[0]!.unitCents;
    const hi = s[s.length - 1]!.unitCents;
    const c = cur.get(id);
    const pack =
      c && c.pack_price_cents != null && c.pack_qty && c.pack_unit
        ? { priceCents: c.pack_price_cents, packQty: c.pack_qty, packUnit: c.pack_unit }
        : null;
    out.push({
      ingredientId: id,
      ingredient: c?.name ?? m.name,
      per: m.per,
      suppliers: s.map((x) => ({ ...x, cheapest: s.length > 1 && x.unitCents === lo })),
      spreadPercent: s.length > 1 && lo > 0 ? Math.round(((hi - lo) / lo) * 1_000_000) / 10_000 : 0,
      current: c ? { vendorName: c.vendor ?? "", unitPrice: pack ? unitPrice(pack) : null } : null,
    });
  }
  out.sort((x, y) => y.spreadPercent - x.spreadPercent || x.ingredient.localeCompare(y.ingredient));
  return { invoices, data: out };
}
