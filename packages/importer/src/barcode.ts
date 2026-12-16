import type { CompanyScope, Sealer } from "@foodcost/db";
import type { Unit } from "@foodcost/costing";
import { InputError } from "@foodcost/kitchen";
import { safeGet } from "./fetch.ts";
import { lookupExtract } from "./off-extract.ts";
import { clean } from "./text.ts";

/**
 * Barcode database lookups, ported from legacy/barcode.js. Server only: the
 * phone's CSP allows no other hosts and API keys stay secret (sealed per
 * company). Built in: Open Food Facts (free), UPCitemdb (a small daily limit
 * without a key), Go-UPC and Barcode Lookup (key needed), and one custom
 * JSON API described by an address and the paths of its fields. The
 * services are asked in the saved order; the first that knows the code wins.
 */
const BASES = () => ({
  off: (process.env.OFF_BASE || "https://world.openfoodfacts.org").replace(/\/+$/, ""),
  upcitemdb: (process.env.UPCITEMDB_BASE || "https://api.upcitemdb.com").replace(/\/+$/, ""),
  goupc: (process.env.GOUPC_BASE || "https://go-upc.com").replace(/\/+$/, ""),
  barcodelookup: (process.env.BARCODELOOKUP_BASE || "https://api.barcodelookup.com").replace(/\/+$/, ""),
});

/* ---------- sizes such as "500 g", "6 x 330 ml", "1,5 l" ---------- */
const UNIT_WORDS: Record<string, [Unit, number] | null> = {
  g: ["g", 1],
  gr: ["g", 1],
  gram: ["g", 1],
  grams: ["g", 1],
  gramm: ["g", 1],
  kg: ["kg", 1],
  kilo: ["kg", 1],
  kilos: ["kg", 1],
  kilogram: ["kg", 1],
  mg: ["g", 0.001],
  ml: ["ml", 1],
  cl: ["ml", 10],
  dl: ["ml", 100],
  l: ["l", 1],
  lt: ["l", 1],
  ltr: ["l", 1],
  liter: ["l", 1],
  litre: ["l", 1],
  liters: ["l", 1],
  litres: ["l", 1],
  oz: ["oz", 1],
  ounce: ["oz", 1],
  ounces: ["oz", 1],
  lb: ["lb", 1],
  lbs: ["lb", 1],
  pound: ["lb", 1],
  pounds: ["lb", 1],
  "fl oz": ["fl oz", 1],
  "fl.oz": ["fl oz", 1],
  "fl. oz": ["fl oz", 1],
  floz: ["fl oz", 1],
  gal: ["gal", 1],
  gallon: ["gal", 1],
  pt: ["pt", 1],
  qt: ["qt", 1],
  pc: ["each", 1],
  pcs: ["each", 1],
  piece: ["each", 1],
  pieces: ["each", 1],
  ct: ["each", 1],
  count: ["each", 1],
  unit: ["each", 1],
  units: ["each", 1],
  stuks: ["each", 1],
  stuk: ["each", 1],
  st: ["each", 1],
  x: null,
};

export function parseSize(text: unknown): { value: number; unit: Unit } | null {
  const s = String(text ?? "")
    .toLowerCase()
    .replace(/,/g, ".")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return null;
  const unitRe = "(fl\\.? ?oz|[a-z]+)";
  let m = new RegExp(`(\\d+)\\s*[x×*]\\s*(\\d+(?:\\.\\d+)?)\\s*${unitRe}`).exec(s);
  let mult = 1;
  let val: number;
  let unit: string;
  if (m) {
    mult = Number(m[1]);
    val = Number(m[2]);
    unit = m[3]!;
  } else {
    m = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unitRe}`).exec(s);
    if (!m) return null;
    val = Number(m[1]);
    unit = m[2]!;
  }
  const key = unit.replace(/\s+/g, " ");
  const w = Object.hasOwn(UNIT_WORDS, key)
    ? UNIT_WORDS[key]
    : Object.hasOwn(UNIT_WORDS, unit.replace(/[ .]/g, ""))
      ? UNIT_WORDS[unit.replace(/[ .]/g, "")]
      : null;
  if (!w || !(val > 0)) return null;
  return { value: Math.round(val * mult * w[1] * 10_000) / 10_000, unit: w[0] };
}

export interface Product {
  name: string;
  brand: string;
  category: string;
  packSize: number | null;
  unit: Unit | null;
  sizeText: string;
  imageUrl: string;
}
function product(src: { name: unknown; brand?: unknown; size?: unknown; category?: unknown; image?: unknown }): Product {
  const size = src.size ? parseSize(src.size) : null;
  return {
    name: clean(src.name, 200),
    brand: clean(src.brand, 80),
    category: clean(src.category, 80),
    packSize: size ? size.value : null,
    unit: size ? size.unit : null,
    sizeText: clean(src.size, 60),
    imageUrl: /^https?:\/\//i.test(String(src.image ?? "")) ? String(src.image).slice(0, 500) : "",
  };
}

/* ---------- services ---------- */
export type ServiceId = "off" | "upcitemdb" | "goupc" | "barcodelookup" | "custom";
export const SERVICES: { id: ServiceId; name: string; needsKey: boolean; site: string; note: string }[] = [
  {
    id: "off",
    name: "Open Food Facts",
    needsKey: false,
    site: "https://world.openfoodfacts.org",
    note: "Free and open food database. No key needed.",
  },
  {
    id: "upcitemdb",
    name: "UPCitemdb",
    needsKey: false,
    site: "https://www.upcitemdb.com",
    note: "Works without a key with a small daily limit; a key raises it.",
  },
  { id: "goupc", name: "Go-UPC", needsKey: true, site: "https://go-upc.com", note: "Needs an API key." },
  { id: "barcodelookup", name: "Barcode Lookup", needsKey: true, site: "https://www.barcodelookup.com", note: "Needs an API key." },
  {
    id: "custom",
    name: "Custom API",
    needsKey: false,
    site: "",
    note: "Any JSON API: an address with {code} and the paths of the fields in its answer.",
  },
];
const MAP_FIELDS = ["name", "brand", "size", "category", "image"] as const;
type FieldMap = Record<(typeof MAP_FIELDS)[number], string>;
/** One service as the lookups use it (secrets opened). */
export interface Service {
  id: ServiceId;
  enabled: boolean;
  key?: string;
  url?: string;
  headerName?: string;
  headerValue?: string;
  map?: FieldMap;
}

const dig = (obj: unknown, path: string | undefined): unknown => {
  if (!path) return undefined;
  let cur = obj;
  for (const part of path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter(Boolean)) {
    if (cur == null || typeof cur !== "object" || !Object.hasOwn(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
};
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
type Json = Record<string, unknown>;
const get = (url: string, timeoutMs: number, headers: Record<string, string> = {}) =>
  safeGet(url, { headers: { Accept: "application/json", ...headers }, timeoutMs, maxBytes: 1024 * 1024 });

/** A product from an Open Food Facts record, live or stored. */
function offProduct(p: Json): Product | null {
  let size = p.quantity;
  if (!parseSize(size) && p.product_quantity && p.product_quantity_unit)
    size = `${String(p.product_quantity)} ${String(p.product_quantity_unit)}`;
  const name = p.product_name || p.generic_name;
  if (!name) return null;
  return product({
    name,
    brand: String(p.brands ?? "").split(",")[0],
    size,
    category: String(p.categories ?? "").split(",")[0],
    image: p.image_front_small_url,
  });
}

const RUN: Record<ServiceId, (code: string, s: Service, timeoutMs: number) => Promise<Product | null>> = {
  async off(code, _s, t) {
    const stored = lookupExtract(code);
    if (stored) return offProduct(stored);
    const r = await get(
      `${BASES().off}/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,generic_name,brands,quantity,product_quantity,product_quantity_unit,categories,image_front_small_url`,
      t,
    );
    const j = r.json as Json | null;
    if (r.status === 404 || (j && j.status === 0)) return null;
    if (r.status !== 200 || !j?.product) throw new Error(`Unexpected answer (HTTP ${r.status})`);
    return offProduct(j.product as Json);
  },
  async upcitemdb(code, s, t) {
    const r = await get(
      `${BASES().upcitemdb}/prod/${s.key ? "v1" : "trial"}/lookup?upc=${encodeURIComponent(code)}`,
      t,
      s.key ? { user_key: s.key, key_type: "3scale" } : {},
    );
    if (r.status === 429) throw new Error("Daily limit reached");
    if (r.status === 404) return null;
    if (r.status !== 200 || !r.json) throw new Error(`Unexpected answer (HTTP ${r.status})`);
    const it = first((r.json as Json).items) as Json | undefined;
    if (!it?.title) return null;
    return product({
      name: it.title,
      brand: it.brand,
      size: it.size || it.weight,
      category: String(it.category ?? "").split(">")[0],
      image: first(it.images),
    });
  },
  async goupc(code, s, t) {
    if (!s.key) throw new Error("No API key set");
    const r = await get(`${BASES().goupc}/api/v1/code/${encodeURIComponent(code)}`, t, { Authorization: `Bearer ${s.key}` });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error("The API key was refused");
    if (r.status !== 200 || !r.json) throw new Error(`Unexpected answer (HTTP ${r.status})`);
    const p = (r.json as Json).product as Json | undefined;
    if (!p?.name) return null;
    const spec = (Array.isArray(p.specs) ? p.specs : []).find(
      (x: unknown) => Array.isArray(x) && /size|weight|quantity|volume/i.test(String(x[0])),
    ) as unknown[] | undefined;
    return product({
      name: p.name,
      brand: p.brand,
      size: spec ? spec[1] : p.name,
      category: String(p.category ?? "")
        .split(">")[0]!
        .trim(),
      image: p.imageUrl,
    });
  },
  async barcodelookup(code, s, t) {
    if (!s.key) throw new Error("No API key set");
    // This service only takes the key in the address.
    const r = await get(
      `${BASES().barcodelookup}/v3/products?barcode=${encodeURIComponent(code)}&formatted=y&key=${encodeURIComponent(s.key)}`,
      t,
    );
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error("The API key was refused");
    if (r.status === 429) throw new Error("Limit reached");
    if (r.status !== 200 || !r.json) throw new Error(`Unexpected answer (HTTP ${r.status})`);
    const p = first((r.json as Json).products) as Json | undefined;
    if (!p || !(p.title || p.product_name)) return null;
    return product({
      name: p.title || p.product_name,
      brand: p.brand,
      size: p.size || p.weight,
      category: String(p.category ?? "")
        .split(">")[0]!
        .trim(),
      image: first(p.images),
    });
  },
  async custom(code, s, t) {
    if (!s.url || !s.url.includes("{code}")) throw new Error("No address set");
    const headers = s.headerName && s.headerValue ? { [s.headerName]: s.headerValue } : {};
    const r = await get(s.url.replace("{code}", encodeURIComponent(code)), t, headers);
    if (r.status === 404) return null;
    if (r.status < 200 || r.status >= 300 || !r.json) throw new Error(`Unexpected answer (HTTP ${r.status})`);
    const m = s.map;
    const name = dig(r.json, m?.name);
    if (!name) return null;
    return product({
      name,
      brand: dig(r.json, m?.brand),
      size: dig(r.json, m?.size),
      category: dig(r.json, m?.category),
      image: dig(r.json, m?.image),
    });
  },
};

export interface LookupResult {
  code: string;
  found: boolean;
  source: ServiceId | null;
  product: Product | null;
  tried: { service: ServiceId; result: "found" | "not found" | "error"; error?: string }[];
  cached?: boolean;
}

// Answers are kept 10 minutes per company and code, so a scanner bouncing on one code asks once.
const cache = new Map<string, { exp: number; val: LookupResult }>();
export const clearBarcodeCache = (companyId?: string) => {
  for (const k of [...cache.keys()]) if (!companyId || k.startsWith(`${companyId}|`)) cache.delete(k);
};

export async function lookupBarcode(
  services: Service[],
  code: string,
  opts: { companyId: string; timeoutMs?: number },
): Promise<LookupResult> {
  const ck = `${opts.companyId}|${code}`;
  const hit = cache.get(ck);
  if (hit && hit.exp > Date.now()) return { ...hit.val, cached: true };
  const tried: LookupResult["tried"] = [];
  let found: Product | null = null;
  let source: ServiceId | null = null;
  for (const s of services) {
    if (!s.enabled) continue;
    try {
      const r = await RUN[s.id](code, s, opts.timeoutMs ?? 6000);
      tried.push({ service: s.id, result: r ? "found" : "not found" });
      if (r) {
        found = r;
        source = s.id;
        break;
      }
    } catch (e) {
      tried.push({ service: s.id, result: "error", error: String((e as Error).message ?? e).slice(0, 200) });
    }
  }
  const val: LookupResult = { code, found: !!found, source, product: found, tried };
  if (found) {
    cache.set(ck, { exp: Date.now() + 600_000, val });
    if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  }
  return val;
}

/** Tries one service with a known code (a jar of hazelnut spread). "ok" means it answered; a key-only service may still not know it. */
export async function testBarcodeService(
  s: Service,
  code = "3017620422003",
): Promise<{ ok: boolean; ms: number; found?: boolean; product?: string; error?: string }> {
  const meta = SERVICES.find((x) => x.id === s.id)!;
  if (meta.needsKey && !s.key) return { ok: false, ms: 0, error: "This service needs an API key." };
  const t0 = Date.now();
  try {
    const r = await RUN[s.id](code, { ...s, enabled: true }, 8000);
    return { ok: true, ms: Date.now() - t0, found: !!r, ...(r ? { product: r.name } : {}) };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: String((e as Error).message ?? e).slice(0, 300) };
  }
}

/* ---------- settings per company ---------- */
const KEY = "barcode.services";
const sealContext = (companyId: string) => `company_settings.value:${companyId}:${KEY}`;
const ENV_KEYS: Partial<Record<ServiceId, string>> = { upcitemdb: "UPCITEMDB_KEY", goupc: "GOUPC_KEY", barcodelookup: "BARCODELOOKUP_KEY" };
const blankMap = (): FieldMap => ({ name: "", brand: "", size: "", category: "", image: "" });
function defaults(): Service[] {
  return [
    { id: "off", enabled: true },
    { id: "upcitemdb", enabled: false, key: "" },
    { id: "goupc", enabled: false, key: "" },
    { id: "barcodelookup", enabled: false, key: "" },
    { id: "custom", enabled: false, url: "", headerName: "", headerValue: "", map: blankMap() },
  ];
}
/** Fills in anything missing and keeps the saved order. Secrets stay sealed here. */
function normalize(saved: unknown): Service[] {
  const out: Service[] = [];
  const base = defaults();
  for (const s of (Array.isArray(saved) ? saved : []) as Partial<Service>[]) {
    const d = base.find((x) => x.id === s?.id);
    if (d && !out.some((o) => o.id === d.id))
      out.push({ ...d, ...s, id: d.id, enabled: s.enabled === true, ...(d.map ? { map: { ...d.map, ...(s.map ?? {}) } } : {}) });
  }
  for (const d of base) if (!out.some((o) => o.id === d.id)) out.push(d);
  return out;
}
async function readSaved(scope: CompanyScope): Promise<Service[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  try {
    return normalize(row ? JSON.parse(row.value) : null);
  } catch {
    return normalize(null);
  }
}

export interface ServiceView {
  id: ServiceId;
  name: string;
  needsKey: boolean;
  site: string;
  note: string;
  enabled: boolean;
  keySet?: boolean;
  url?: string;
  headerName?: string;
  headerValueSet?: boolean;
  map?: FieldMap;
}
export async function getBarcodeServices(scope: CompanyScope): Promise<ServiceView[]> {
  return (await readSaved(scope)).map((s) => {
    const meta = SERVICES.find((m) => m.id === s.id)!;
    const env = ENV_KEYS[s.id] ? process.env[ENV_KEYS[s.id]!]?.trim() : "";
    return {
      ...meta,
      enabled: s.enabled,
      ...("key" in s ? { keySet: !!s.key || !!env } : {}),
      ...(s.id === "custom"
        ? { url: s.url ?? "", headerName: s.headerName ?? "", headerValueSet: !!s.headerValue, map: s.map ?? blankMap() }
        : {}),
    };
  });
}

export interface ServiceInput {
  id: string;
  enabled?: boolean;
  key?: string;
  url?: string;
  headerName?: string;
  headerValue?: string;
  map?: Partial<FieldMap>;
}

/** Checks a list in the order to ask; a secret left out keeps its saved value, "" removes it. */
function merge(old: Service[], list: ServiceInput[], sealer: Sealer | null, companyId: string): Service[] {
  if (!Array.isArray(list)) throw new InputError("Send the services as a list.", "services");
  const seal = (v: string | undefined, prev: string | undefined, field: string) => {
    if (v === undefined) return prev ?? "";
    const t = String(v ?? "")
      .trim()
      .slice(0, 300);
    if (t && !sealer)
      throw new InputError(
        "The server has no FOODCOST_SEAL_KEY, so it can't store keys safely. Ask whoever runs the server to set it.",
        field,
      );
    return t ? sealer!.seal(t, sealContext(companyId)) : "";
  };
  const out: Service[] = [];
  for (const [i, p] of list.entries()) {
    const prev = old.find((o) => o.id === p?.id);
    if (!prev) throw new InputError("That service isn't known.", `services.${i}`);
    if (out.some((o) => o.id === p.id)) throw new InputError("A service is listed twice.", `services.${i}`);
    const o: Service = { ...prev, enabled: p.enabled === undefined ? prev.enabled : p.enabled === true };
    if ("key" in prev) o.key = seal(p.key, prev.key, `services.${i}.key`);
    if (p.id === "custom") {
      o.url = String(p.url ?? prev.url ?? "")
        .trim()
        .slice(0, 500);
      if (o.url) {
        let u: URL;
        try {
          u = new URL(o.url.replace("{code}", "0"));
        } catch {
          throw new InputError("That address isn't valid.", `services.${i}.url`);
        }
        if (u.protocol !== "http:" && u.protocol !== "https:")
          throw new InputError("The address must start with http:// or https://.", `services.${i}.url`);
        if (!o.url.includes("{code}")) throw new InputError("Put {code} in the address where the barcode goes.", `services.${i}.url`);
      }
      o.headerName = String(p.headerName ?? prev.headerName ?? "")
        .trim()
        .slice(0, 100);
      if (o.headerName && !/^[A-Za-z0-9-]+$/.test(o.headerName))
        throw new InputError("A header name has only letters, digits and hyphens.", `services.${i}.headerName`);
      o.headerValue = seal(p.headerValue, prev.headerValue, `services.${i}.headerValue`);
      o.map = { ...(prev.map ?? blankMap()) };
      for (const f of MAP_FIELDS) if (p.map?.[f] !== undefined) o.map[f] = String(p.map[f]).trim().slice(0, 100);
      if (o.enabled && (!o.url || !o.map.name))
        throw new InputError("A custom service needs an address and the path of the product name.", `services.${i}`);
    }
    out.push(o);
  }
  for (const d of old) if (!out.some((o) => o.id === d.id)) out.push(d);
  return out;
}

export async function setBarcodeServices(scope: CompanyScope, sealer: Sealer | null, list: ServiceInput[]): Promise<ServiceView[]> {
  const merged = merge(await readSaved(scope), list, sealer, scope.companyId);
  const v = JSON.stringify(merged);
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key: KEY, value: v, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: v, updated_at: now }))
    .execute();
  clearBarcodeCache(scope.companyId);
  return getBarcodeServices(scope);
}

/** The services with secrets opened (and keys from the environment where none is saved), in the order to ask.
 * `override`: unsaved values to try one service with, before saving them. */
export async function barcodeServices(scope: CompanyScope, sealer: Sealer | null, override?: ServiceInput): Promise<Service[]> {
  const open = (v: string | undefined) => (v && sealer ? sealer.open(v, sealContext(scope.companyId)) : "");
  const opened = (await readSaved(scope)).map((s) => {
    const env = ENV_KEYS[s.id] ? (process.env[ENV_KEYS[s.id]!]?.trim() ?? "") : "";
    const key = "key" in s ? open(s.key) || env : undefined;
    return { ...s, ...(key !== undefined ? { key } : {}), ...(s.id === "custom" ? { headerValue: open(s.headerValue) } : {}) };
  });
  if (!override) return opened;
  const plain: Sealer = { seal: (v) => v, open: (v) => v, sealBytes: (v) => v, openBytes: (v) => v };
  return merge(opened, [{ ...override, enabled: true }], plain, scope.companyId);
}
