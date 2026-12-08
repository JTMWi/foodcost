"use strict";
/*
 * Barcode database lookups. Runs on the server only: the browser's CSP blocks other hosts, API keys stay secret,
 * and one place decides which services are asked, in which order.
 *
 * Built in: Open Food Facts (free, no key), UPCitemdb (works without a key with a small daily limit),
 * Go-UPC and Barcode Lookup (key needed), and one "custom" provider: any JSON API described by a URL template
 * and the paths of the fields in its answer.
 * Requests refuse private and loopback addresses (an admin typing a URL must not be able to probe the internal
 * network) unless BARCODE_ALLOW_PRIVATE=true. Each service's base URL can be replaced by an environment variable,
 * for a self-hosted mirror or for tests.
 */
const http = require("http");
const https = require("https");
const dns = require("dns");
const net = require("net");

const allowPrivate = () => process.env.BARCODE_ALLOW_PRIVATE === "true";
const BASES = () => ({
  off: (process.env.OFF_BASE || "https://world.openfoodfacts.org").replace(/\/+$/, ""),
  upcitemdb: (process.env.UPCITEMDB_BASE || "https://api.upcitemdb.com").replace(/\/+$/, ""),
  goupc: (process.env.GOUPC_BASE || "https://go-upc.com").replace(/\/+$/, ""),
  barcodelookup: (process.env.BARCODELOOKUP_BASE || "https://api.barcodelookup.com").replace(/\/+$/, ""),
});
const UA = "foodcost/1.0 (self-hosted recipe costing app)";

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const s = String(ip).toLowerCase();
  if (s === "::1" || s === "::") return true;
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) return isPrivateIp(m[1]);
  return /^(fc|fd|fe[89ab])/.test(s);
}
/* `allowHost` (a lower-case hostname) is let through even when it is on a private network: used for the one server
   an admin configured on purpose, such as a self-hosted Mealie, without opening the whole network to every lookup. */
const lookupFor = (allowHost) => function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, options, (err, address, family) => {
    if (err) return cb(err);
    const list = Array.isArray(address) ? address : [{ address, family }];
    if (!allowPrivate() && !(allowHost && String(hostname).toLowerCase() === allowHost) && list.some((x) => isPrivateIp(x.address))) return cb(Object.assign(new Error("That address is not allowed."), { code: "EBLOCKED" }));
    cb(null, address, family);
  });
};

/* GET a URL and parse the JSON answer. Follows up to 3 redirects, re-checking each address. */
function getJson(urlStr, { headers = {}, timeoutMs = 6000, maxBytes = 1024 * 1024, allowHost = "" } = {}, depth = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch { return reject(new Error("The address is not a valid URL.")); }
    if (u.protocol !== "http:" && u.protocol !== "https:") return reject(new Error("Only http and https addresses are allowed."));
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && !allowPrivate() && host.toLowerCase() !== allowHost && isPrivateIp(host)) return reject(new Error("That address is not allowed."));
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(u, { method: "GET", headers: { "User-Agent": UA, Accept: "application/json", ...headers }, lookup: lookupFor(allowHost), timeout: timeoutMs }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (depth >= 3) return reject(new Error("Too many redirects."));
        let next; try { next = new URL(res.headers.location, u).toString(); } catch { return reject(new Error("Bad redirect.")); }
        return getJson(next, { headers, timeoutMs, maxBytes, allowHost }, depth + 1).then(resolve, reject);
      }
      const chunks = []; let size = 0;
      res.on("data", (c) => { size += c.length; if (size > maxBytes) { req.destroy(new Error("The answer was too large.")); return; } chunks.push(c); });
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString("utf8");
        let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, json, text, raw, headers: res.headers });
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("The service took too long to answer.")));
    req.on("error", reject);
    req.end();
  });
}

/* ---------- sizes such as "500 g", "6 x 330 ml", "1,5 l" ---------- */
const UNIT_WORDS = {
  g: ["g", 1], gr: ["g", 1], gram: ["g", 1], grams: ["g", 1], gramm: ["g", 1], kg: ["kg", 1], kilo: ["kg", 1], kilos: ["kg", 1], kilogram: ["kg", 1], mg: ["g", 0.001],
  ml: ["ml", 1], cl: ["ml", 10], dl: ["ml", 100], l: ["l", 1], lt: ["l", 1], ltr: ["l", 1], liter: ["l", 1], litre: ["l", 1], liters: ["l", 1], litres: ["l", 1],
  oz: ["oz", 1], ounce: ["oz", 1], ounces: ["oz", 1], lb: ["lb", 1], lbs: ["lb", 1], pound: ["lb", 1], pounds: ["lb", 1],
  "fl oz": ["fl oz", 1], "fl.oz": ["fl oz", 1], "fl. oz": ["fl oz", 1], floz: ["fl oz", 1], gal: ["gal", 1], gallon: ["gal", 1], pt: ["pt", 1], qt: ["qt", 1],
  pc: ["each", 1], pcs: ["each", 1], piece: ["each", 1], pieces: ["each", 1], ct: ["each", 1], count: ["each", 1], unit: ["each", 1], units: ["each", 1], stuks: ["each", 1], stuk: ["each", 1], st: ["each", 1], x: null,
};
function parseSize(text) {
  const s = String(text == null ? "" : text).toLowerCase().replace(/,/g, ".").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const unitRe = "(fl\\.? ?oz|[a-z]+)";
  let m = new RegExp("(\\d+)\\s*[x×*]\\s*(\\d+(?:\\.\\d+)?)\\s*" + unitRe).exec(s);
  let mult = 1, val, unit;
  if (m) { mult = Number(m[1]); val = Number(m[2]); unit = m[3]; }
  else {
    m = new RegExp("(\\d+(?:\\.\\d+)?)\\s*" + unitRe).exec(s);
    if (!m) return null;
    val = Number(m[1]); unit = m[2];
  }
  const w = UNIT_WORDS[unit.replace(/\s+/g, " ")] || UNIT_WORDS[unit.replace(/[ .]/g, "")];
  if (!w || !(val > 0)) return null;
  return { value: Math.round(val * mult * w[1] * 10000) / 10000, unit: w[0] };
}

const cleanStr = (v, max = 200) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max));
function product(src) {
  const size = src.size ? parseSize(src.size) : null;
  return {
    name: cleanStr(src.name), brand: cleanStr(src.brand, 80), category: cleanStr(src.category, 80),
    packSize: size ? size.value : null, unit: size ? size.unit : null, sizeText: cleanStr(src.size, 60),
    imageUrl: /^https?:\/\//i.test(String(src.image || "")) ? String(src.image).slice(0, 500) : "",
  };
}

/* ---------- providers ---------- */
const PROVIDERS = [
  { id: "off", name: "Open Food Facts", needsKey: false, site: "https://world.openfoodfacts.org", note: "Free and open food database. No key needed." },
  { id: "upcitemdb", name: "UPCitemdb", needsKey: false, site: "https://www.upcitemdb.com", note: "Works without a key with a small daily limit; a key raises it." },
  { id: "goupc", name: "Go-UPC", needsKey: true, site: "https://go-upc.com", note: "Needs an API key." },
  { id: "barcodelookup", name: "Barcode Lookup", needsKey: true, site: "https://www.barcodelookup.com", note: "Needs an API key." },
  { id: "custom", name: "Custom API", needsKey: false, site: "", note: "Any JSON API: give a URL with {code} and the paths of the fields in its answer." },
];
const dig = (obj, path) => {
  if (!path) return undefined;
  let cur = obj;
  for (const part of String(path).replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)) { if (cur == null) return undefined; cur = cur[part]; }
  return cur;
};
const first = (v) => (Array.isArray(v) ? v[0] : v);

const run = {
  async off(code, c) {
    const r = await getJson(`${BASES().off}/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,generic_name,brands,quantity,product_quantity,product_quantity_unit,categories,image_front_small_url`, { timeoutMs: c.timeoutMs });
    if (r.status === 404 || (r.json && r.json.status === 0)) return null;
    if (r.status !== 200 || !r.json || !r.json.product) throw new Error("Unexpected answer (HTTP " + r.status + ")");
    const p = r.json.product;
    let size = p.quantity;
    if (!parseSize(size) && p.product_quantity && p.product_quantity_unit) size = p.product_quantity + " " + p.product_quantity_unit;
    const name = p.product_name || p.generic_name;
    if (!name) return null;
    return product({ name, brand: String(p.brands || "").split(",")[0], size, category: String(p.categories || "").split(",")[0], image: p.image_front_small_url });
  },
  async upcitemdb(code, c) {
    const key = c.key;
    const r = await getJson(`${BASES().upcitemdb}/prod/${key ? "v1" : "trial"}/lookup?upc=${encodeURIComponent(code)}`, { timeoutMs: c.timeoutMs, headers: key ? { user_key: key, key_type: "3scale" } : {} });
    if (r.status === 429) throw new Error("Daily limit reached");
    if (r.status === 404) return null;
    if (r.status !== 200 || !r.json) throw new Error("Unexpected answer (HTTP " + r.status + ")");
    const it = first(r.json.items);
    if (!it || !it.title) return null;
    return product({ name: it.title, brand: it.brand, size: it.size || it.weight, category: String(it.category || "").split(">")[0], image: first(it.images) });
  },
  async goupc(code, c) {
    if (!c.key) throw new Error("No API key set");
    const r = await getJson(`${BASES().goupc}/api/v1/code/${encodeURIComponent(code)}`, { timeoutMs: c.timeoutMs, headers: { Authorization: "Bearer " + c.key } });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error("The API key was refused");
    if (r.status !== 200 || !r.json) throw new Error("Unexpected answer (HTTP " + r.status + ")");
    const p = r.json.product;
    if (!p || !p.name) return null;
    const spec = (Array.isArray(p.specs) ? p.specs : []).find((s) => Array.isArray(s) && /size|weight|quantity|volume/i.test(String(s[0])));
    return product({ name: p.name, brand: p.brand, size: spec ? spec[1] : p.name, category: String(p.category || "").split(">")[0].trim(), image: p.imageUrl });
  },
  async barcodelookup(code, c) {
    if (!c.key) throw new Error("No API key set");
    const r = await getJson(`${BASES().barcodelookup}/v3/products?barcode=${encodeURIComponent(code)}&formatted=y&key=${encodeURIComponent(c.key)}`, { timeoutMs: c.timeoutMs });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error("The API key was refused");
    if (r.status === 429) throw new Error("Limit reached");
    if (r.status !== 200 || !r.json) throw new Error("Unexpected answer (HTTP " + r.status + ")");
    const p = first(r.json.products);
    if (!p || !(p.title || p.product_name)) return null;
    return product({ name: p.title || p.product_name, brand: p.brand, size: p.size || p.weight, category: String(p.category || "").split(">")[0].trim(), image: first(p.images) });
  },
  async custom(code, c) {
    if (!c.url || !c.url.includes("{code}")) throw new Error("No address set");
    const headers = c.headerName && c.headerValue ? { [c.headerName]: c.headerValue } : {};
    const r = await getJson(c.url.replace("{code}", encodeURIComponent(code)), { timeoutMs: c.timeoutMs, headers });
    if (r.status === 404) return null;
    if (r.status < 200 || r.status >= 300 || !r.json) throw new Error("Unexpected answer (HTTP " + r.status + ")");
    const m = c.map || {};
    const name = dig(r.json, m.name);
    if (!name) return null;
    return product({ name, brand: dig(r.json, m.brand), size: dig(r.json, m.size), category: dig(r.json, m.category), image: dig(r.json, m.image) });
  },
};

/* ---------- settings ---------- */
const MASK = "••••";
function defaults() {
  return [
    { id: "off", enabled: true },
    { id: "upcitemdb", enabled: false, key: "" },
    { id: "goupc", enabled: false, key: "" },
    { id: "barcodelookup", enabled: false, key: "" },
    { id: "custom", enabled: false, url: "", headerName: "", headerValue: "", map: { name: "", brand: "", size: "", category: "", image: "" } },
  ];
}
/* Fill in anything missing and keep the saved order. */
function normalize(saved) {
  const out = [], base = defaults();
  for (const s of Array.isArray(saved) ? saved : []) {
    const d = base.find((x) => x.id === (s && s.id));
    if (d && !out.some((o) => o.id === d.id)) out.push({ ...d, ...s, map: d.map ? { ...d.map, ...(s.map || {}) } : undefined });
  }
  for (const d of base) if (!out.some((o) => o.id === d.id)) out.push(d);
  return out.map((o) => (o.map ? o : (delete o.map, o)));
}
const maskKey = (k) => (k ? MASK + String(k).slice(-4) : "");
function publicConfig(list) {
  return normalize(list).map((p) => {
    const meta = PROVIDERS.find((m) => m.id === p.id) || {};
    const o = { ...p, name: meta.name, needsKey: meta.needsKey, note: meta.note, site: meta.site };
    if ("key" in o) { o.keySet = !!o.key; o.key = maskKey(o.key); }
    if ("headerValue" in o) { o.headerValueSet = !!o.headerValue; o.headerValue = maskKey(o.headerValue); }
    return o;
  });
}
/* Validate and merge an update from the admin; masked secrets keep their old value. */
function mergeConfig(oldList, body, fail) {
  if (!body || !Array.isArray(body.providers)) throw fail(400, "providers must be a list.");
  const old = normalize(oldList), out = [];
  for (const p of body.providers) {
    if (!p || typeof p !== "object") throw fail(400, "Each provider must be an object.");
    const prev = old.find((o) => o.id === p.id);
    if (!prev) throw fail(400, `Unknown provider "${p.id}".`);
    if (out.some((o) => o.id === p.id)) throw fail(400, `Provider "${p.id}" is listed twice.`);
    const o = { ...prev, enabled: p.enabled === true };
    const secret = (v, prevV) => (v === undefined || (typeof v === "string" && v.startsWith(MASK)) ? prevV : String(v == null ? "" : v).trim().slice(0, 300));
    if ("key" in prev) o.key = secret(p.key, prev.key);
    if (p.id === "custom") {
      o.url = String(p.url == null ? prev.url : p.url).trim().slice(0, 500);
      if (o.url) {
        let u; try { u = new URL(o.url.replace("{code}", "0")); } catch { throw fail(400, "The custom address is not a valid URL."); }
        if (u.protocol !== "http:" && u.protocol !== "https:") throw fail(400, "The custom address must start with http:// or https://.");
        if (!o.url.includes("{code}")) throw fail(400, "The custom address must contain {code} where the barcode goes.");
      }
      o.headerName = String(p.headerName == null ? prev.headerName : p.headerName).trim().slice(0, 100);
      if (o.headerName && !/^[A-Za-z0-9-]+$/.test(o.headerName)) throw fail(400, "The header name may only use letters, digits and hyphens.");
      o.headerValue = secret(p.headerValue, prev.headerValue);
      o.map = { ...prev.map };
      for (const f of ["name", "brand", "size", "category", "image"]) if (p.map && p.map[f] !== undefined) o.map[f] = String(p.map[f]).trim().slice(0, 100);
      if (o.enabled && (!o.url || !o.map.name)) throw fail(400, "A custom provider needs an address and the path of the product name.");
    }
    out.push(o);
  }
  for (const d of old) if (!out.some((o) => o.id === d.id)) out.push(d);
  return out;
}

const cache = new Map();
/* Ask the enabled services in order; the first that knows the code wins. */
async function lookup(code, list, { timeoutMs = 6000 } = {}) {
  const hit = cache.get(code);
  if (hit && hit.exp > Date.now()) return { ...hit.val, cached: true };
  const tried = []; let found = null, source = null;
  for (const p of normalize(list)) {
    if (!p.enabled || !run[p.id]) continue;
    try {
      const r = await run[p.id](code, { ...p, timeoutMs });
      tried.push({ provider: p.id, result: r ? "found" : "not found" });
      if (r) { found = r; source = p.id; break; }
    } catch (e) { tried.push({ provider: p.id, result: "error", error: String(e.message || e).slice(0, 200) }); }
  }
  const val = { code, found: !!found, source, product: found, tried };
  if (found) { cache.set(code, { exp: Date.now() + 600000, val }); if (cache.size > 500) cache.delete(cache.keys().next().value); }
  return val;
}
const clearCache = () => cache.clear();
/* Try one service with a known code; "ok" means it answered without an error (a key-only service may still say "not found"). */
async function testProvider(p, code = "3017620422003", { timeoutMs = 8000 } = {}) {
  const t0 = Date.now();
  if (!run[p.id]) return { ok: false, ms: 0, error: "Unknown service." };
  try { const r = await run[p.id](code, { ...p, enabled: true, timeoutMs }); return { ok: true, ms: Date.now() - t0, found: !!r, ...(r ? { product: r.name || "" } : {}) }; }
  catch (e) { return { ok: false, ms: Date.now() - t0, error: String(e.message || e).slice(0, 300) }; }
}

module.exports = { testProvider, lookup, parseSize, getJson, isPrivateIp, PROVIDERS, normalize, publicConfig, mergeConfig, clearCache, defaults, MASK };
