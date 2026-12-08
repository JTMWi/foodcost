"use strict";
/*
 * Recipe import: from a Mealie server (its REST API) or from any web page that carries schema.org Recipe data
 * (almost every recipe site does, as JSON-LD). Both are turned into the same "draft": name, servings, ingredient
 * lines already split into quantity, unit and name and matched against the price list, steps, candidate pictures and
 * the nutrition the source states. The person reviews the drafts, then commit creates the recipes (and any ingredients
 * they chose to add, optionally with nutrition looked up in USDA / Open Food Facts).
 * Everything that talks to other hosts runs here on the server (the browser's CSP allows no other hosts).
 * Routes are registered from api.js.
 */
const crypto = require("crypto");
const { getJson } = require("./barcode");

const clean = (v, max = 4000) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max));
const MASK = "••••";
const maskTok = (t) => (t ? MASK + String(t).slice(-4) : "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= text helpers ================= */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", deg: "°", frac12: "½", frac14: "¼", frac34: "¾", eacute: "é", egrave: "è", ouml: "ö", uuml: "ü", auml: "ä", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", times: "×" };
function decode(s) {
  return String(s == null ? "" : s).replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return Object.prototype.hasOwnProperty.call(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m;
  });
}
const stripTags = (s) => decode(String(s == null ? "" : s).replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|li|div|h\d)>/gi, "\n").replace(/<[^>]*>/g, ""));
const FRAC = { "½": " 1/2", "⅓": " 1/3", "⅔": " 2/3", "¼": " 1/4", "¾": " 3/4", "⅕": " 1/5", "⅖": " 2/5", "⅗": " 3/5", "⅘": " 4/5", "⅙": " 1/6", "⅚": " 5/6", "⅛": " 1/8", "⅜": " 3/8", "⅝": " 5/8", "⅞": " 7/8" };

/* ================= ingredient lines ================= */
/* unit words (English and Dutch) -> [app unit, factor]. Anything else that is a counting word becomes "each". */
const W = (u, f, ...words) => words.forEach((w) => { UNITS[w] = [u, f]; });
const UNITS = {};
W("g", 1, "g", "gr", "gram", "grams", "gramme", "grammes", "gm"); W("kg", 1, "kg", "kilo", "kilos", "kilogram", "kilograms", "kgs");
W("g", 0.001, "mg"); W("oz", 1, "oz", "ounce", "ounces"); W("lb", 1, "lb", "lbs", "pound", "pounds");
W("ml", 1, "ml", "mls", "milliliter", "milliliters", "millilitre", "millilitres"); W("ml", 10, "cl", "centiliter", "centiliters", "centilitre"); W("ml", 100, "dl", "deciliter", "deciliters", "decilitre");
W("l", 1, "l", "liter", "liters", "litre", "litres");
W("tsp", 1, "tsp", "tsps", "teaspoon", "teaspoons", "tl", "theelepel", "theelepels", "koffielepel", "koffielepels", "kl"); W("tbsp", 1, "tbsp", "tbsps", "tbs", "tblsp", "tablespoon", "tablespoons", "el", "eetlepel", "eetlepels", "eetl", "soeplepel");
W("cup", 1, "cup", "cups"); W("cup", 1, "kop", "kopje", "kopjes"); W("pt", 1, "pt", "pint", "pints"); W("qt", 1, "qt", "quart", "quarts"); W("gal", 1, "gal", "gallon", "gallons");
W("tsp", 0.0625, "pinch", "pinches", "snuf", "snufje", "mespunt", "mespuntje"); W("tsp", 0.125, "dash", "dashes");
const COUNT_WORDS = new Set(["stuk", "stuks", "stukje", "stukjes", "st", "piece", "pieces", "pc", "pcs", "whole", "clove", "cloves", "teen", "teentje", "teentjes", "tenen", "slice", "slices", "plak", "plakje", "plakjes", "blik", "blikje", "blikken", "can", "cans", "tin", "tins", "pack", "packs", "package", "pak", "pakje", "pakken", "bunch", "bunches", "bos", "bosje", "bosjes", "sprig", "sprigs", "takje", "takjes", "stalk", "stalks", "stengel", "stengels", "handful", "handvol", "jar", "jars", "pot", "potje", "stick", "sticks", "head", "heads", "krop", "kropje", "bag", "zak", "zakje", "bottle", "fles", "flesje", "knob", "stukje"]);
const PLAIN_COUNT = new Set(["stuk", "stuks", "st", "piece", "pieces", "pc", "pcs", "whole", "stukje", "stukjes"]);
const NOQTY_RE = /\b(to taste|naar smaak|as needed|as required|nodig|voor het bakken|for frying|for serving|om te serveren|for garnish|ter garnering|optional|optioneel)\b/i;

const NUM = "(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?)";
const QTY_RE = new RegExp("^(" + NUM + ")(?:\\s*(?:-|–|—|to|tot|à)\\s*(" + NUM + "))?");
function toNum(s) {
  s = String(s).trim();
  let m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s); if (m) return +m[1] + +m[2] / +m[3];
  m = /^(\d+)\/(\d+)$/.exec(s); if (m) return +m[2] ? +m[1] / +m[2] : NaN;
  return parseFloat(s.replace(",", "."));
}
const r4 = (n) => Math.round(n * 10000) / 10000;

/* "2 1/2 cups flour, sifted" -> { q: 2.5, u: "cup", name: "flour", note: "sifted" } */
function parseLine(raw) {
  let t = decode(String(raw == null ? "" : raw)).replace(/[   ]/g, " ");
  t = t.replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (c) => FRAC[c]).replace(/(\d)\s+( \d+\/\d+)/g, "$1$2").replace(/(\d) (\d)\/(\d)/g, "$1 $2/$3");
  t = t.replace(/^[\s•·*\-–—▢☐□]+/, "").replace(/\s+/g, " ").trim();
  const out = { text: t, q: 0, u: "each", name: "", note: "", approx: false };
  if (!t) return out;
  let rest = t, q = null, range = false;
  const m = QTY_RE.exec(rest);
  if (m) {
    const a = toNum(m[1]), b = m[2] ? toNum(m[2]) : null;
    if (Number.isFinite(a)) { q = b != null && Number.isFinite(b) && b > a ? (a + b) / 2 : a; range = b != null && b > a; rest = rest.slice(m[0].length).trim(); }
  } else {
    const p = /^(?:a|an|een|one)?\s*(pinch|pinches|snuf|snufje|mespunt|mespuntje|dash|dashes|handful|handvol)\b(?:\s+of|\s+van)?\s*/i.exec(rest);
    if (p) { q = 1; rest = (p[1] + " " + rest.slice(p[0].length)).trim(); }
  }
  /* "2 x 400 g" and "1 (14 oz) can" */
  let mult = 1, inner = null;
  if (q != null) {
    const x = new RegExp("^[x×]\\s*(" + NUM + ")").exec(rest); if (x) { mult = toNum(x[1]); rest = rest.slice(x[0].length).trim(); }
    const paren = /^\((?:about |ca\.? |approx\.? )?(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\.?\)\s*/.exec(rest);
    if (paren && UNITS[paren[2].toLowerCase()]) { inner = [toNum(paren[1]), paren[2].toLowerCase()]; rest = rest.slice(paren[0].length).trim(); }
    else { const p2 = /^\([^)]*\)\s*/.exec(rest); if (p2) { out.note = clean(p2[0].replace(/[()]/g, ""), 120); rest = rest.slice(p2[0].length).trim(); } }
  }
  /* unit word */
  let unit = null, factor = 1;
  if (q != null) {
    const w = /^([A-Za-zÀ-ÿ]+)\.?(?=\s|$|[,;(])/.exec(rest) || /^([A-Za-zÀ-ÿ]+)\./.exec(rest);
    let word = w ? w[1].toLowerCase() : "";
    if (word === "fl" || word === "fluid") { const f2 = /^(fl\.?|fluid)\s*(oz\.?|ounces?)\s*/i.exec(rest); if (f2) { unit = "fl oz"; rest = rest.slice(f2[0].length).trim(); word = ""; } }
    if (!unit && word && UNITS[word]) { [unit, factor] = UNITS[word]; if (/^(pinch|pinches|snuf|snufje|mespunt|mespuntje|dash|dashes|kop|kopje|kopjes)$/.test(word)) out.approx = true; rest = rest.slice(w[0].length).trim(); }
    else if (!unit && word && COUNT_WORDS.has(word)) { unit = "each"; if (!PLAIN_COUNT.has(word)) out.note = clean((out.note ? out.note + ", " : "") + word, 120); rest = rest.slice(w[0].length).trim(); }
    else if (!unit) { const glued = /^([a-zA-Z]+)(?=\s|$|[,;(])/.exec(rest); if (glued && UNITS[glued[1].toLowerCase()]) { [unit, factor] = UNITS[glued[1].toLowerCase()]; rest = rest.slice(glued[0].length).trim(); } }
    /* a repeated unit word, as in "1 3/4 cups cups milk" */
    if (unit && w && w[1] && new RegExp("^" + w[1].replace(/[^\w]/g, "") + "\\b\\.?\\s+", "i").test(rest)) rest = rest.replace(new RegExp("^" + w[1].replace(/[^\w]/g, "") + "\\b\\.?\\s+", "i"), "");
    /* "can of tomatoes" after a bracket size */
    if (inner && !unit) { const w3 = /^([A-Za-zÀ-ÿ]+)\.?\s*/.exec(rest); if (w3 && COUNT_WORDS.has(w3[1].toLowerCase())) rest = rest.slice(w3[0].length).trim(); }
    const pr = /^\(([^)]*)\)\s*/.exec(rest); if (pr) { out.note = clean([out.note, pr[1]].filter(Boolean).join(", "), 120); rest = rest.slice(pr[0].length).trim(); }
    rest = rest.replace(/^(of|van|de|het|d')\s+/i, "").trim();
  }
  if (inner) { const [a, b] = [inner[0], UNITS[inner[1]]]; q = q * mult * a * 1; unit = b[0]; factor = b[1]; mult = 1; }
  if (q != null) { q = q * mult * factor; if (!unit) unit = "each"; }
  /* name and note */
  let name = rest, note = out.note;
  const cut = /\s*(?:,|;|\s[-–—]\s|\()\s*/.exec(name);
  if (cut && cut.index > 0) { const tail = name.slice(cut.index + cut[0].length).replace(/\)\s*$/, ""); name = name.slice(0, cut.index); note = clean([note, tail].filter(Boolean).join(", "), 160); }
  if (NOQTY_RE.test(name)) name = name.replace(NOQTY_RE, "");
  name = clean(name.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, ""), 120);
  if (name && /^(and|en|or|of)\s/i.test(name)) name = name.replace(/^(and|en|or|of)\s+/i, "");
  Object.assign(out, { q: q == null || !Number.isFinite(q) ? 0 : r4(q), u: q == null ? "g" : unit || "each", name, note, range });
  if (!out.q) { out.u = "g"; }
  return out;
}

/* ================= matching against the price list ================= */
const STOP = new Set(["all", "purpose", "fresh", "freshly", "finely", "roughly", "coarsely", "chopped", "diced", "sliced", "minced", "grated", "peeled", "large", "small", "medium", "big", "ripe", "raw", "whole", "organic", "good", "quality", "extra", "virgin", "the", "a", "an", "of", "and", "or", "de", "het", "een", "van", "en", "vers", "verse", "gesneden", "gehakt", "geraspte", "grote", "kleine", "middelgrote", "biologische"]);
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
function singular(w) {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(oes|ses|xes|ches|shes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}
const tokens = (s, keepStop) => fold(s).replace(/\([^)]*\)/g, " ").split(/[^a-z0-9]+/).filter(Boolean).map(singular).filter((w) => keepStop || !STOP.has(w));
function score(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  if (ta.join(" ") === tb.join(" ")) return 0.95;
  const sa = new Set(ta), sb = new Set(tb), inter = [...sa].filter((x) => sb.has(x)).length;
  const small = sa.size <= sb.size ? sa : sb, big = sa.size <= sb.size ? sb : sa;
  if ([...small].every((x) => big.has(x))) return 0.8 - Math.min(0.15, (big.size - small.size) * 0.05);
  return inter / (sa.size + sb.size - inter);
}
const AUTO = 0.75;
/* names: [{ name, kind: "ingredient"|"group" }] */
function match(name, names) {
  const k = String(name || "").trim().toLowerCase();
  if (!k) return { type: "none", candidates: [] };
  const exact = names.find((x) => x.name.toLowerCase() === k);
  const all = names.map((x) => ({ ...x, score: exact && x === exact ? 1 : score(name, x.name) })).filter((x) => x.score >= 0.4)
    .sort((x, y) => y.score - x.score || x.name.length - y.name.length).slice(0, 5);
  const top = all[0];
  if (!top) return { type: "none", candidates: [] };
  return { type: top.score >= 1 ? "exact" : top.score >= AUTO ? "close" : "none", name: top.score >= AUTO ? top.name : "", score: Math.round(top.score * 100) / 100, candidates: all.map((x) => ({ name: x.name, kind: x.kind, score: Math.round(x.score * 100) / 100 })) };
}
/* a readable ingredient name for a new price-list entry */
function newName(n) {
  const t = String(n || "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const cleaned = t.split(" ").filter((w) => !STOP.has(fold(w)) || t.split(" ").length === 1).join(" ").trim() || t;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/* ================= nutrition stated by a source ================= */
/* "250 kcal", "10 g", "300 mg", 12 -> number in the unit asked ("g", "mg" or "kcal") */
function amount(v, want) {
  if (v == null || v === "") return null;
  const m = /(-?\d+(?:[.,]\d+)?)\s*([a-zA-Zµ]*)/.exec(String(v));
  if (!m) return null;
  let n = parseFloat(m[1].replace(",", ".")); if (!Number.isFinite(n) || n < 0) return null;
  const u = m[2].toLowerCase();
  if (want === "g") { if (u === "mg") n /= 1000; else if (u === "kg") n *= 1000; else if (u === "µg" || u === "mcg") n /= 1e6; }
  else if (want === "mg") { if (u === "g") n *= 1000; else if (u === "µg" || u === "mcg") n /= 1000; }
  else if (want === "kcal") { if (u === "kj") n /= 4.184; }
  return n;
}
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
/* schema.org NutritionInformation and Mealie's nutrition object share these field names */
function statedNutrition(n) {
  if (!n || typeof n !== "object") return null;
  const g = (k) => r1(amount(n[k], "g"));
  let kcal = amount(n.calories, "kcal"); if (kcal == null && n.energy) kcal = amount(n.energy, "kcal");
  const mg = n.sodiumContent == null ? null : amount(n.sodiumContent, "mg"); /* a bare number is taken as milligrams */
  const o = { kcal: kcal == null ? null : Math.round(kcal), fat: g("fatContent"), sat: g("saturatedFatContent"), carb: g("carbohydrateContent"), sugar: g("sugarContent"), fiber: g("fiberContent"), protein: g("proteinContent"), salt: mg == null ? null : r1(mg * 2.5 / 1000) };
  return Object.values(o).some((v) => v != null) ? o : null;
}

/* ================= web pages (schema.org Recipe) ================= */
const typeIs = (n, t) => { const x = n && n["@type"]; return Array.isArray(x) ? x.includes(t) : x === t; };
function walk(node, out, depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return;
  if (Array.isArray(node)) { node.forEach((x) => walk(x, out, depth + 1)); return; }
  if (typeIs(node, "Recipe")) out.push(node);
  for (const k of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "hasPart"]) if (node[k]) walk(node[k], out, depth + 1);
}
function jsonLdBlocks(html) {
  const out = []; const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) {
    const body = m[1].replace(/^\s*<!--/, "").replace(/-->\s*$/, "").replace(/^\s*\/\/<!\[CDATA\[|\/\/\]\]>\s*$/g, "").trim();
    try { out.push(JSON.parse(body)); } catch { try { out.push(JSON.parse(body.replace(/[\u0000-\u001f]+/g, " "))); } catch { /* skip bad block */ } }
  }
  return out;
}
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
function stepTexts(ins) {
  const out = [];
  const add = (v) => { const t = stripTags(v).split(/\n+/).map((x) => clean(x)).filter(Boolean); out.push(...t); };
  (function go(v, d) {
    if (v == null || d > 4) return;
    if (typeof v === "string") { add(v); return; }
    if (Array.isArray(v)) { v.forEach((x) => go(x, d + 1)); return; }
    if (typeof v === "object") {
      if (v.itemListElement) { go(v.itemListElement, d + 1); return; }
      if (v.text) add(v.text); else if (v.name) add(v.name);
    }
  })(ins, 0);
  return out;
}
function servingsFrom(y) {
  for (const v of asList(y)) { const m = /(\d+(?:[.,]\d+)?)/.exec(String(v)); if (m) { const n = parseFloat(m[1].replace(",", ".")); if (n > 0 && n < 1000) return n; } }
  return null;
}
function imageUrls(v) {
  const out = [];
  (function go(x, d) {
    if (x == null || d > 3) return;
    if (typeof x === "string") out.push(x); else if (Array.isArray(x)) x.forEach((y) => go(y, d + 1)); else if (typeof x === "object") go(x.url || x.contentUrl, d + 1);
  })(v, 0);
  return out;
}
const metaContent = (html, names) => {
  const out = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0], nm = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag), ct = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (nm && ct && names.includes(nm[1].toLowerCase())) out.push(decode(ct[1]));
  }
  return out;
};
/* returns a source object, or null when the page has no recipe data */
function extractRecipe(html, pageUrl) {
  const found = []; jsonLdBlocks(html).forEach((b) => walk(b, found));
  const r = found.find((x) => asList(x.recipeIngredient || x.ingredients).length) || found[0];
  if (!r) return null;
  const abs = (u) => { try { return new URL(decode(u), pageUrl).toString(); } catch { return null; } };
  /* the same picture is often listed several times at different sizes (?resize=...): one candidate per address without the query */
  const seenPic = new Set();
  const images = [...imageUrls(r.image), ...metaContent(html, ["og:image", "og:image:url", "twitter:image"])].map(abs).filter((u) => u && /^https?:/i.test(u))
    .filter((u) => { const k = u.split(/[?#]/)[0]; if (seenPic.has(k)) return false; seenPic.add(k); return true; }).slice(0, 6);
  return {
    name: clean(stripTags(r.name), 120) || clean(stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1]), 120),
    servings: servingsFrom(r.recipeYield),
    ingredients: asList(r.recipeIngredient || r.ingredients).map((x) => clean(stripTags(x), 300)).filter(Boolean),
    steps: stepTexts(r.recipeInstructions),
    images, nutrition: statedNutrition(r.nutrition), url: pageUrl,
    description: clean(stripTags(r.description), 600),
  };
}

/* ================= Mealie ================= */
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^\[|\]$/g, ""); } catch { return ""; } };
function cleanBase(u) {
  const t = String(u || "").trim().replace(/\/+$/, "");
  let x; try { x = new URL(t); } catch { throw new Error("That isn't a valid address. Use something like http://192.168.1.9:9925"); }
  if (x.protocol !== "http:" && x.protocol !== "https:") throw new Error("The address must start with http:// or https://");
  return x.origin + (x.pathname !== "/" ? x.pathname.replace(/\/+$/, "") : "");
}
function mealieClient(cfg) {
  const base = cleanBase(cfg.url), allowHost = hostOf(base);
  const headers = { Accept: "application/json", ...(cfg.token ? { Authorization: "Bearer " + cfg.token } : {}) };
  const get = (p, o = {}) => getJson(base + p, { headers: { ...headers, ...(o.headers || {}) }, timeoutMs: o.timeoutMs || 12000, maxBytes: o.maxBytes || 4 * 1024 * 1024, allowHost });
  const fail = (r, what) => {
    if (r.status === 401 || r.status === 403) throw new Error("Mealie refused the API token. Create a new one under your Mealie profile → API Tokens.");
    if (r.status === 404) throw new Error(what + " wasn't found on that Mealie server.");
    throw new Error("Unexpected answer from Mealie (HTTP " + r.status + ")");
  };
  return { base, get, fail };
}
async function mealieAbout(cfg) {
  const c = mealieClient(cfg);
  const about = await c.get("/api/app/about", { timeoutMs: 8000 });
  if (about.status !== 200 || !about.json) throw new Error(about.status === 404 ? "That address doesn't look like a Mealie server (no /api/app/about)." : "Unexpected answer from the server (HTTP " + about.status + ")");
  const me = await c.get("/api/users/self", { timeoutMs: 8000 });
  if (me.status === 401 || me.status === 403) throw new Error("Mealie is reachable (version " + (about.json.version || "?") + ") but refused the API token.");
  if (me.status !== 200 || !me.json) throw new Error("Mealie is reachable but the API token check failed (HTTP " + me.status + ")");
  return { version: String(about.json.version || ""), user: String(me.json.username || me.json.fullName || me.json.email || "") };
}
async function mealieList(cfg) {
  const c = mealieClient(cfg), items = [];
  for (let page = 1; page <= 30; page++) {
    const r = await c.get(`/api/recipes?page=${page}&perPage=100&orderBy=name&orderDirection=asc`);
    if (r.status !== 200 || !r.json) c.fail(r, "The recipe list");
    const list = Array.isArray(r.json.items) ? r.json.items : Array.isArray(r.json) ? r.json : [];
    for (const x of list) if (x && x.slug) items.push({ id: String(x.id || x.slug), slug: String(x.slug), name: clean(x.name, 160), tags: asList(x.tags).map((t) => clean(t && t.name, 40)).filter(Boolean).slice(0, 6), categories: asList(x.recipeCategory).map((t) => clean(t && t.name, 40)).filter(Boolean).slice(0, 4) });
    const total = Number(r.json.total_pages || r.json.totalPages || 1);
    if (!Array.isArray(r.json.items) || page >= total) break;
  }
  return items;
}
function mealieDraft(r) {
  const lines = asList(r.recipeIngredient).map((i) => {
    if (!i || typeof i !== "object") return clean(stripTags(i), 300);
    const food = i.food && (i.food.name || i.food.pluralName), unit = i.unit && (i.unit.abbreviation || i.unit.name), units = i.unit ? [i.unit.abbreviation, i.unit.name, i.unit.pluralName].filter(Boolean) : [];
    const q = Number(i.quantity);
    if (food && !i.disableAmount) return { parsed: { q: Number.isFinite(q) && q > 0 ? q : 0, unit: String(unit || ""), units, name: clean(food, 120), note: clean(i.note, 160) }, text: clean(i.display || i.originalText || [i.quantity, unit, food, i.note].filter(Boolean).join(" "), 300) };
    return clean(stripTags(i.originalText || i.display || i.note || i.title), 300);
  }).filter((x) => (typeof x === "string" ? x : x.text));
  const steps = asList(r.recipeInstructions).map((s) => clean(stripTags(typeof s === "string" ? s : [s && s.title, s && s.text].filter(Boolean).join(": ")), 4000)).filter(Boolean);
  const servings = Number(r.recipeServings) > 0 ? Number(r.recipeServings) : Number(r.recipeYieldQuantity) > 0 ? Number(r.recipeYieldQuantity) : servingsFrom(r.recipeYield);
  return { name: clean(r.name, 120), servings, ingredients: lines, steps, nutrition: statedNutrition(r.nutrition), url: "", description: clean(stripTags(r.description), 600) };
}

/* Mealie's unit objects carry names such as "cup", "gram" or "eetlepel": reuse the line parser's unit table */
function unitFromMealie(name, q) {
  const w = fold(name).trim().replace(/\.$/, "");
  if (UNITS[w]) return { u: UNITS[w][0], q: q * UNITS[w][1], approx: /pinch|dash|snuf|mespunt/.test(w) };
  if (!w) return { u: "each", q };
  return null;
}

/* ================= pictures ================= */
async function fetchPicture(url, { headers = {}, allowHost = "", maxBytes, sniff }) {
  const r = await getJson(url, { headers: { Accept: "image/webp,image/png,image/jpeg,*/*", ...headers }, timeoutMs: 15000, maxBytes, allowHost });
  if (r.status !== 200) return null;
  const mime = sniff(r.raw); if (!mime) return null;
  return { buf: r.raw, mime };
}

module.exports = function registerImport(c) {
  const { hist, route, fail, readJson, need, key, getDoc, putDoc, loadPrices, fixGroups, eff, U, allRecipes, a, sniffImage, IMAGE_MAX, nutrition } = c;
  const mgr = (me, what) => { if (!["admin", "manager"].includes(me.role)) throw fail(403, `Your role (${me.role}) can't ${what}.`); };
  const hex = (n) => crypto.randomBytes(n).toString("hex");

  /* ---- settings ---- */
  const loadSettings = async () => { const d = (await getDoc("_import")) || {}; return { mealie: { url: "", token: "", ...(d.mealie || {}) }, staged: d.staged || {}, learned: d.learned && typeof d.learned === "object" ? d.learned : {} }; };
  let chain = Promise.resolve();
  const locked = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const saveSettings = (s) => putDoc("_import", { mealie: s.mealie, staged: s.staged, learned: s.learned || {}, updated: Date.now() });
  const settingsOut = (s, me) => ({ mealie: { url: s.mealie.url, token: maskTok(s.mealie.token), tokenSet: !!s.mealie.token, configured: !!(s.mealie.url && s.mealie.token) }, learned: Object.keys(s.learned || {}).length, editable: me.role === "admin" });

  route("GET", "/import/settings", async ({ me }) => {
    mgr(me, "see import settings"); need("read", "prices", me, "see import settings");
    return { status: 200, body: settingsOut(await loadSettings(), me) };
  });
  route("PUT", "/import/settings", async ({ me, req }) => {
    if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't change import settings.`);
    const b = await readJson(req);
    return { status: 200, body: await locked(async () => {
      const s = await loadSettings();
      if (b.mealie) {
        if (typeof b.mealie !== "object") throw fail(400, "mealie must be an object.");
        if (b.mealie.url !== undefined) { const u = String(b.mealie.url || "").trim(); if (u) { try { s.mealie.url = cleanBase(u); } catch (e) { throw fail(400, e.message); } } else s.mealie.url = ""; }
        if (b.mealie.token !== undefined && !(typeof b.mealie.token === "string" && b.mealie.token.startsWith(MASK))) {
          const t = String(b.mealie.token || "").trim();
          if (t.length > 4000 || /[\s\r\n]/.test(t)) throw fail(400, "That doesn't look like an API token.");
          s.mealie.token = t;
        }
      }
      await saveSettings(s); return settingsOut(s, me);
    }) };
  });
  route("DELETE", "/import/learned", async ({ me }) => {
    mgr(me, "forget learned matches");
    return locked(async () => { const s = await loadSettings(), n = Object.keys(s.learned).length; s.learned = {}; await saveSettings(s); return { status: 200, body: { forgotten: n } }; });
  });
  route("POST", "/import/mealie/test", async ({ me, req }) => {
    mgr(me, "test the Mealie connection");
    const b = await readJson(req), s = await loadSettings();
    const cfg = { url: b && b.url ? String(b.url) : s.mealie.url, token: b && b.token && !String(b.token).startsWith(MASK) ? String(b.token).trim() : s.mealie.token };
    if (!cfg.url) throw fail(400, "Enter the Mealie address first.");
    const t0 = Date.now();
    try { return { status: 200, body: { ok: true, ...(await mealieAbout(cfg)), ms: Date.now() - t0 } }; } catch (e) { return { status: 200, body: { ok: false, ms: Date.now() - t0, error: String(e.message || e).slice(0, 300) } }; }
  });

  route("GET", "/import/mealie/recipes", async ({ me }) => {
    mgr(me, "import recipes"); need("write", "recipe", me, "import recipes");
    const s = await loadSettings(); if (!s.mealie.url || !s.mealie.token) throw fail(400, "Set the Mealie address and API token first.");
    let list; try { list = await mealieList(s.mealie); } catch (e) { throw fail(502, e.message); }
    const done = new Map(); for (const r of await allRecipes()) if (r.src && r.src.type === "mealie") done.set(r.src.ref, r.name);
    return { status: 200, body: { total: list.length, data: list.map((x) => ({ ...x, imported: done.has(x.id) })) } };
  });

  /* ---- drafts ---- */
  async function toDraft(src, P, names, ctx) {
    const lines = src.ingredients.map((raw) => {
      let p;
      if (raw && typeof raw === "object") {
        const us = raw.parsed.units && raw.parsed.units.length ? raw.parsed.units : [raw.parsed.unit];
        let un = null; for (const x of us) { un = unitFromMealie(x, raw.parsed.q); if (un) break; }
        if (raw.parsed.q > 0 && un) p = { text: raw.text, q: r4(un.q), u: un.u, name: raw.parsed.name, note: raw.parsed.note, approx: un.approx };
        else p = parseLine(raw.text);
        if (raw.parsed.name && (!p.name || un === null)) p = { ...p, name: raw.parsed.name || p.name };
      } else p = parseLine(raw);
      let m = p.name ? match(p.name, names) : { type: "none", candidates: [] };
      const lt = p.name && ctx.learned ? ctx.learned[key(p.name)] : "", lm = lt ? names.find((x) => x.name.toLowerCase() === String(lt).toLowerCase()) : null;
      if (lm) m = { type: "learned", name: lm.name, score: 1, candidates: m.candidates };   // an earlier import taught this match
      const mapped = m.type === "none" ? "" : m.name;
      return { text: p.text, q: p.q || "", u: p.u, n: mapped || newName(p.name), create: !mapped && !!p.name, from: clean(p.name, 120), match: m.type, score: m.score || 0, candidates: m.candidates, note: p.note || "", approx: !!p.approx || !!p.range, noQty: !p.q };
    }).filter((l) => l.text);
    return { ref: src.ref, type: src.type, url: src.url || "", name: src.name, servings: src.servings, servingsGuessed: !src.servings, lines, steps: src.steps, nutrition: src.nutrition, description: src.description, images: ctx.images, image: ctx.image, needsImage: ctx.images.length > 1 && !ctx.image, alreadyImported: ctx.dup || "" };
  }
  async function stagePicture(me, pic, from) {
    const id = hex(12);
    await a.run("INSERT INTO images (id, mime, size, data, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [id, pic.mime, pic.buf.length, pic.buf, me.id === "open" ? null : me.id, Date.now()]);
    return { id, from, hash: crypto.createHash("sha1").update(pic.buf).digest("hex"), size: pic.buf.length };
  }
  const pool = async (items, n, fn) => { const out = new Array(items.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; };

  route("POST", "/import/preview", async ({ me, req }) => {
    mgr(me, "import recipes"); need("write", "recipe", me, "import recipes"); need("write", "prices", me, "import recipes");
    const body = await readJson(req), s = await loadSettings();
    const slugs = asList(body.mealie).map(String).filter(Boolean), urls = asList(body.urls).map((u) => String(u).trim()).filter(Boolean);
    if (!slugs.length && !urls.length) throw fail(400, "Give mealie (a list of recipe ids) or urls (a list of web addresses).");
    if (slugs.length + urls.length > 25) throw fail(400, "Import at most 25 recipes at a time.");
    if (slugs.length && (!s.mealie.url || !s.mealie.token)) throw fail(400, "Set the Mealie address and API token first.");
    const P = await loadPrices(); fixGroups(P);
    const have = new Map(); for (const r of await allRecipes()) if (r.src && r.src.ref) have.set(r.src.ref, r.name);
    const names = [...Object.values(P.book).map((b) => ({ name: b.n, kind: "ingredient" })), ...Object.values(P.groups).map((g) => ({ name: g.n, kind: "group" }))];
    const mc = slugs.length ? mealieClient(s.mealie) : null;
    const drafts = [], errors = [], staged = [];
    const jobs = [...slugs.map((x) => ({ t: "mealie", x })), ...urls.map((x) => ({ t: "url", x }))];
    const res = await pool(jobs, 3, async (j) => {
      try {
        if (j.t === "mealie") {
          const r = await mc.get("/api/recipes/" + encodeURIComponent(j.x));
          if (r.status !== 200 || !r.json) mc.fail(r, "Recipe " + j.x);
          const d = mealieDraft(r.json); d.ref = String(r.json.id || j.x); d.type = "mealie"; d.url = mc.base + "/g/home/r/" + (r.json.slug || j.x);
          const pics = [];
          for (const f of ["original", "min-original"]) {
            let pic = null; try { pic = await fetchPicture(`${mc.base}/api/media/recipes/${encodeURIComponent(d.ref)}/images/${f}.webp`, { headers: { Authorization: "Bearer " + s.mealie.token }, allowHost: hostOf(mc.base), maxBytes: IMAGE_MAX, sniff: sniffImage }); } catch { /* none */ }
            if (pic) { const st = await stagePicture(me, pic, "Mealie"); staged.push(st); pics.push({ id: st.id, from: "Mealie" }); break; }
          }
          return await toDraft(d, P, names, { images: pics, image: pics[0] ? pics[0].id : null, dup: have.get(d.ref) || "", learned: s.learned });
        }
        let u; try { u = new URL(j.x); } catch { throw new Error("That isn't a valid web address."); }
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http and https addresses work.");
        const r = await getJson(u.toString(), { headers: { Accept: "text/html,application/xhtml+xml" }, timeoutMs: 15000, maxBytes: 4 * 1024 * 1024 });
        if (r.status === 403 || r.status === 429) throw new Error("The site refused the request (HTTP " + r.status + "). Some sites block automatic readers.");
        if (r.status !== 200) throw new Error("The page answered HTTP " + r.status + ".");
        const cs = (/charset=([\w-]+)/i.exec(String(r.headers["content-type"] || "")) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(r.raw.subarray(0, 4096).toString("latin1")) || [])[1];
        let html = r.text; if (cs && !/^utf-?8$/i.test(cs)) { try { html = new TextDecoder(cs).decode(r.raw); } catch { /* keep utf8 */ } }
        const d = extractRecipe(html, u.toString());
        if (!d) throw new Error("No recipe data found on that page. Most recipe sites include it; this one doesn't (or builds the page in the browser).");
        if (!d.ingredients.length) throw new Error("The page has a recipe but no ingredient list.");
        d.ref = u.toString(); d.type = "url";
        const pics = [], seen = new Set();
        for (const iu of d.images) {
          if (pics.length >= 4) break;
          try {
            const pic = await fetchPicture(iu, { headers: { Referer: u.toString() }, maxBytes: IMAGE_MAX, sniff: sniffImage });
            if (!pic) continue;
            const h = crypto.createHash("sha1").update(pic.buf).digest("hex"); if (seen.has(h)) continue; seen.add(h);
            const st = await stagePicture(me, pic, new URL(iu).hostname); staged.push(st); pics.push({ id: st.id, from: st.from });
          } catch { /* skip this picture */ }
        }
        return await toDraft(d, P, names, { images: pics, image: pics.length === 1 ? pics[0].id : null, dup: have.get(d.ref) || "", learned: s.learned });
      } catch (e) { errors.push({ ref: j.x, error: String(e.message || e).slice(0, 300) }); return null; }
    });
    res.forEach((d) => d && drafts.push(d));
    if (staged.length) await locked(async () => {
      const st = await loadSettings(), now = Date.now();
      for (const x of staged) st.staged[x.id] = now;
      for (const [id, t] of Object.entries(st.staged)) if (now - t > 24 * 3600 * 1000) { const used = (await allRecipes()).some((r) => (r.photos || []).some((p) => p.id === id)); if (!used) await a.run("DELETE FROM images WHERE id = ?", [id]); delete st.staged[id]; }
      await saveSettings(st);
    });
    return { status: 200, body: { drafts, errors } };
  });

  /* ---- commit ---- */
  route("POST", "/import/commit", async ({ me, req }) => {
    mgr(me, "import recipes"); need("write", "recipe", me, "import recipes"); need("write", "prices", me, "import recipes");
    hist.setSrc("import");
    const body = await readJson(req);
    if (!Array.isArray(body.drafts) || !body.drafts.length || body.drafts.length > 25) throw fail(400, "drafts must be a list of 1 to 25 recipes.");
    const out = await locked(async () => {
      const P = await loadPrices(); fixGroups(P);
      const st = await loadSettings(), created = [], newIng = [], recipes = [];
      for (const [di, d] of body.drafts.entries()) {
        if (!d || typeof d !== "object") throw fail(400, `drafts[${di}] must be an object.`);
        const name = clean(d.name, 120); if (!name) throw fail(400, `drafts[${di}].name is required.`);
        const sv = Number(String(d.servings == null ? "" : d.servings).replace(",", ".")); if (!(sv > 0 && sv < 100000)) throw fail(400, `drafts[${di}].servings must be a number above 0.`);
        if (!Array.isArray(d.lines) || d.lines.length > 300) throw fail(400, `drafts[${di}].lines must be a list of at most 300.`);
        const items = [];
        for (const [li, l] of d.lines.entries()) {
          const n = clean(l && l.n, 120); if (!n) continue;
          const uq = String(l.u || "g").trim().toLowerCase(); if (!U[uq]) throw fail(400, `drafts[${di}].lines[${li}].u must be one of: ${Object.keys(U).join(", ")}.`);
          const qn = l.q === "" || l.q == null ? 0 : Number(String(l.q).replace(",", ".")); if (!(qn >= 0) || qn > 1e9) throw fail(400, `drafts[${di}].lines[${li}].q must be a number of 0 or more.`);
          let b = eff(P, n);
          if (!b) {
            const k = key(n);
            if (P.book[k]) b = P.book[k];
            else { P.book[k] = { n, price: "", pq: "", pu: "kg", cat: "", vendor: "", sku: "" }; fixGroups(P); b = P.book[k]; newIng.push(k); }
          }
          const from = clean(l.from, 120);
          if (from && key(from) !== key(n)) {   // learn: this wording means that ingredient or group; a line left as a new ingredient forgets it
            if (newIng.includes(key(n))) delete st.learned[key(from)]; else st.learned[key(from)] = n;
            const ks = Object.keys(st.learned); if (ks.length > 3000) delete st.learned[ks[0]];
          }
          items.push({ n, q: qn ? String(r4(qn)) : "", u: uq, price: b.price || "", pq: b.pq || "", pu: b.pu || "kg" });
        }
        if (!items.length) items.push({ n: "", q: "", u: "g", price: "", pq: "", pu: "kg" });
        const steps = asList(d.steps).slice(0, 100).map((t) => ({ t: clean(t, 4000), img: "" })).filter((s) => s.t);
        let photos = [];
        if (d.image) {
          const id = String(d.image); if (!/^[a-f0-9]{24}$/.test(id) || !(await a.get("SELECT id FROM images WHERE id = ?", [id]))) throw fail(400, `drafts[${di}].image isn't a known picture.`);
          photos = [{ id }];
        }
        const ref = d.nutrition && typeof d.nutrition === "object" ? Object.fromEntries(["kcal", "fat", "sat", "carb", "sugar", "fiber", "protein", "salt"].filter((k) => Number.isFinite(Number(d.nutrition[k])) && d.nutrition[k] !== null).map((k) => [k, Number(d.nutrition[k])])) : null;
        const doc = { id: "r" + hex(6), name, servings: String(r4(sv)), items, steps, photos, updated: Date.now(),
          src: { type: d.type === "mealie" ? "mealie" : "url", ref: clean(d.ref, 500), url: clean(d.url, 500), at: Date.now() }, ...(ref && Object.keys(ref).length ? { ref: { perServing: ref, from: d.type === "mealie" ? "Mealie" : "the recipe page" } } : {}) };
        await putDoc(doc.id, doc); created.push(doc.id); recipes.push({ id: doc.id, name, lines: items.length });
        if (d.image) delete st.staged[d.image];
      }
      /* pictures offered but not chosen are removed, even when the draft didn't list them */
      for (const d of body.drafts) for (const im of asList(d.images)) { const id = String(im && im.id || ""); if (st.staged[id] && id !== d.image) { await a.run("DELETE FROM images WHERE id = ?", [id]); delete st.staged[id]; } }
      for (const id of asList(body.discard)) { const x = String(id); if (st.staged[x]) { await a.run("DELETE FROM images WHERE id = ?", [x]); delete st.staged[x]; } }
      if (newIng.length) await putDoc("_prices", { book: P.book, groups: P.groups, updated: Date.now() });
      await saveSettings(st);
      return { recipes, newIng };
    });
    const P2 = await loadPrices(); fixGroups(P2);
    const filled = [], missed = [];
    if (body.autoNutrition === true && out.newIng.length && nutrition && nutrition.lookup) {
      const targets = out.newIng.slice(0, 40);
      await pool(targets, 3, async (k) => {
        const b = P2.book[k]; if (!b) return;
        try { const r = await nutrition.lookup(b.n); if (r) { b.nu = r.nu; filled.push({ ingredient: b.n, from: r.name, database: r.db }); } else missed.push(b.n); } catch { missed.push(b.n); }
      });
      if (filled.length) await locked(async () => { const P3 = await loadPrices(); fixGroups(P3); for (const f of filled) { const k = key(f.ingredient); if (P3.book[k] && !P3.book[k].nu && P2.book[k].nu) P3.book[k].nu = P2.book[k].nu; } await putDoc("_prices", { book: P3.book, groups: P3.groups, updated: Date.now() }); });
      for (const k of out.newIng.slice(40)) if (P2.book[k]) missed.push(P2.book[k].n);
    }
    return { status: 201, body: { recipes: out.recipes, newIngredients: out.newIng.map((k) => P2.book[k] ? P2.book[k].n : k), nutritionFilled: filled, nutritionMissing: missed } };
  });
};
Object.assign(module.exports, { parseLine, match, score, tokens, newName, extractRecipe, statedNutrition, mealieDraft, unitFromMealie, cleanBase, UNITS });
