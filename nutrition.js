"use strict";
/*
 * Nutrition: look up nutrition values in USDA FoodData Central and Open Food Facts (a European open database),
 * and work out the nutrition of recipes and menu items. Lookups run on the server (the browser's CSP allows no
 * other hosts, and the USDA key stays secret). Values are per 100 g; ingredients store them as `nu` in the price list.
 * Routes are registered from api.js.
 */
const { getJson } = require("./barcode");
const NU = require("./public/nutrition-calc.js");

const BASE = () => ({
  usda: (process.env.USDA_BASE || "https://api.nal.usda.gov").replace(/\/+$/, ""),
  off: (process.env.OFF_SEARCH_BASE || "https://search.openfoodfacts.org").replace(/\/+$/, ""),
});
const MASK = "••••";
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const clean = (v, max = 200) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max));

/* ---------- USDA FoodData Central ---------- */
/* nutrient numbers: 208 energy kcal (957/958 Atwater), 268 kJ, 203 protein, 204 fat, 205 carbohydrate, 291 fibre, 269 sugars, 606 saturates, 307 sodium (mg) */
function usdaValues(list) {
  const by = {};
  for (const n of Array.isArray(list) ? list : []) {
    const code = String(n.nutrientNumber != null ? n.nutrientNumber : n.nutrient && n.nutrient.number || ""), v = num(n.value != null ? n.value : n.amount);
    if (code && v != null && !(code in by)) by[code] = { v, unit: String(n.unitName || (n.nutrient && n.nutrient.unitName) || "").toLowerCase() };
  }
  const pick = (...codes) => { for (const c of codes) if (by[c]) return by[c].v; return null; };
  let kcal = pick("208", "957", "958");
  if (kcal == null && by["268"]) kcal = by["268"].v / 4.184;
  const sodium = pick("307");
  const nu = { kcal, fat: pick("204"), sat: pick("606"), carb: pick("205"), sugar: pick("269", "269.3"), fiber: pick("291"), protein: pick("203"), salt: sodium == null ? null : sodium * 2.5 / 1000 };
  for (const k of Object.keys(nu)) nu[k] = r2(nu[k]);
  return nu;
}
async function usdaSearch(q, o) {
  const types = o.branded ? "Foundation,SR Legacy,Branded" : "Foundation,SR Legacy";
  const r = await getJson(`${BASE().usda}/fdc/v1/foods/search?api_key=${encodeURIComponent(o.key)}&query=${encodeURIComponent(q)}&pageSize=${o.limit}&dataType=${encodeURIComponent(types)}`, { timeoutMs: 10000 });
  if (r.status === 429) throw new Error("USDA limit reached. A personal key (free) raises it.");
  if (r.status === 403 || r.status === 401) throw new Error("USDA refused the API key.");
  if (r.status !== 200 || !r.json) throw new Error("Unexpected answer from USDA (HTTP " + r.status + ")");
  return (r.json.foods || []).map((f) => ({
    source: "usda", id: String(f.fdcId), name: clean(f.description), brand: clean(f.brandOwner || f.brandName, 80), type: clean(f.dataType, 40), nutrition: usdaValues(f.foodNutrients),
  })).filter((x) => x.name && NU.has(x.nutrition));
}
const CU = require("./public/cost-calc.js").U; // unit factors come from the shared costing file
const VOL_ML = { cup: CU.cup[1], tbsp: CU.tbsp[1], tablespoon: CU.tbsp[1], tsp: CU.tsp[1], teaspoon: CU.tsp[1], "fl oz": CU["fl oz"][1], ml: 1, milliliter: 1, l: CU.l[1], liter: CU.l[1], pint: CU.pt[1], quart: CU.qt[1] };
/* grams per ml and per piece, from the portions USDA lists for a food */
async function usdaDetail(id, o) {
  const r = await getJson(`${BASE().usda}/fdc/v1/food/${encodeURIComponent(id)}?api_key=${encodeURIComponent(o.key)}`, { timeoutMs: 10000 });
  if (r.status !== 200 || !r.json) throw new Error("Couldn't read the food from USDA (HTTP " + r.status + ")");
  const out = { gml: null, ge: null, note: "" };
  for (const p of r.json.foodPortions || []) {
    const gw = num(p.gramWeight), amt = num(p.amount) || 1; if (!(gw > 0)) continue;
    const unit = clean(p.measureUnit && (p.measureUnit.name || p.measureUnit.abbreviation)).toLowerCase(), mod = clean(p.modifier).toLowerCase();
    const vol = VOL_ML[unit] || VOL_ML[(mod.match(/^(fl oz|tablespoon|teaspoon|cup|tbsp|tsp|ml)/) || [])[1]];
    if (vol && out.gml == null) out.gml = gw / (amt * vol);
    else if (!vol && out.ge == null && (/^(each|piece|undetermined|unit)?$/.test(unit) || /(small|medium|large|each|piece|slice|clove)/.test(mod))) out.ge = r2(gw / amt);
  }
  if (out.gml != null) out.gml = Math.round(out.gml * 1000) / 1000;
  out.note = [out.gml != null ? `${out.gml} g per ml` : "", out.ge != null ? `${out.ge} g per piece` : ""].filter(Boolean).join(", ");
  return out;
}

/* ---------- Open Food Facts ---------- */
function offValues(n) {
  n = n || {};
  const g = (k) => num(n[k + "_100g"]);
  let kcal = g("energy-kcal"); if (kcal == null && g("energy") != null) kcal = g("energy") / 4.184;
  let salt = g("salt"); if (salt == null && g("sodium") != null) salt = g("sodium") * 2.5;
  const nu = { kcal, fat: g("fat"), sat: g("saturated-fat"), carb: g("carbohydrates"), sugar: g("sugars"), fiber: g("fiber"), protein: g("proteins"), salt };
  for (const k of Object.keys(nu)) nu[k] = r2(nu[k]);
  return nu;
}
/* Open Food Facts' own text search ("search-a-licious"). The older cgi/search.pl is closed to anonymous callers. */
async function offSearch(q, o) {
  const r = await getJson(`${BASE().off}/search?q=${encodeURIComponent(q)}&page_size=${o.limit}&fields=code,product_name,generic_name,brands,nutriments,quantity`, { timeoutMs: 12000 });
  if (r.status === 429) throw new Error("Open Food Facts is busy. Try again in a moment.");
  if (r.status !== 200 || !r.json) throw new Error("Unexpected answer from Open Food Facts (HTTP " + r.status + ")");
  return (r.json.hits || []).map((p) => {
    const liquid = /\b\d+([.,]\d+)?\s*(ml|cl|l)\b/i.test(String(p.quantity || ""));
    const brand = (Array.isArray(p.brands) ? p.brands[0] : String(p.brands || "").split(",")[0]) || "";
    return { source: "off", id: String(p.code || ""), name: clean(p.product_name || p.generic_name), brand: clean(String(brand).replace(/^[a-z]{2}:/, ""), 80), type: "Packaged product", nutrition: offValues(p.nutriments), ...(liquid ? { gml: 1, note: "A liquid: per 100 ml, taken as 100 g (1 g per ml)." } : {}) };
  }).filter((x) => x.name && NU.has(x.nutrition));
}

/* ---------- settings ---------- */
const defaults = () => ({ usda: { enabled: true, key: "" }, off: { enabled: true } });
const normalize = (d) => { const b = defaults(); d = d || {}; return { usda: { ...b.usda, ...(d.usda || {}) }, off: { ...b.off, ...(d.off || {}) } }; };
const maskKey = (k) => (k ? MASK + String(k).slice(-4) : "");
const usdaKey = (s) => s.usda.key || process.env.USDA_API_KEY || "DEMO_KEY";

module.exports = function registerNutrition(c) {
  const { route, fail, readJson, need, key, num: cnum, getDoc, putDoc, loadPrices, loadMenu, fixGroups, eff, U, idParam } = c;
  const loadSettings = async () => normalize(await getDoc("_nutrition"));
  const resolver = (P) => (name) => { const b = eff(P, name); return b && b.nu ? b.nu : null; };
  const mgr = (me, what) => { if (!["admin", "manager"].includes(me.role)) throw fail(403, `Your role (${me.role}) can't ${what}.`); };

  route("GET", "/nutrition/settings", async ({ me }) => {
    need("read", "prices", me, "see nutrition settings"); mgr(me, "see nutrition settings");
    const s = await loadSettings(), k = usdaKey(s);
    return { status: 200, body: { usda: { enabled: s.usda.enabled, key: maskKey(s.usda.key), keySet: !!(s.usda.key || process.env.USDA_API_KEY), usingDemoKey: k === "DEMO_KEY" }, off: { enabled: s.off.enabled }, editable: me.role === "admin" } };
  });
  route("PUT", "/nutrition/settings", async ({ me, req }) => {
    if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't change nutrition settings.`);
    const b = await readJson(req), s = await loadSettings();
    if (b.usda) {
      if (typeof b.usda !== "object") throw fail(400, "usda must be an object.");
      if (b.usda.enabled !== undefined) s.usda.enabled = b.usda.enabled === true;
      if (b.usda.key !== undefined && !(typeof b.usda.key === "string" && b.usda.key.startsWith(MASK))) {
        const k = String(b.usda.key || "").trim(); if (!/^[A-Za-z0-9_-]{0,80}$/.test(k)) throw fail(400, "The USDA key may only have letters, digits, dashes and underscores.");
        s.usda.key = k;
      }
    }
    if (b.off && b.off.enabled !== undefined) s.off.enabled = b.off.enabled === true;
    await putDoc("_nutrition", { ...s, updated: Date.now() });
    return { status: 200, body: { usda: { enabled: s.usda.enabled, key: maskKey(s.usda.key), keySet: !!(s.usda.key || process.env.USDA_API_KEY), usingDemoKey: usdaKey(s) === "DEMO_KEY" }, off: { enabled: s.off.enabled }, editable: true } };
  });

  /* does the database answer? (an unsaved key typed in the form can be tried before it is saved) */
  route("POST", "/nutrition/test", async ({ me, req }) => {
    mgr(me, "test the nutrition databases");
    const b = await readJson(req), s = await loadSettings();
    const source = b && b.source;
    if (!["usda", "off"].includes(source)) throw fail(400, "source must be usda or off.");
    let key = usdaKey(s);
    if (source === "usda" && b.key !== undefined && !String(b.key).startsWith(MASK)) { key = String(b.key || "").trim() || "DEMO_KEY"; if (!/^[A-Za-z0-9_-]{1,80}$/.test(key)) throw fail(400, "The USDA key may only have letters, digits, dashes and underscores."); }
    const t0 = Date.now();
    try {
      const r = source === "usda" ? await usdaSearch("apple", { key, limit: 1 }) : await offSearch("apple", { limit: 1 });
      return { status: 200, body: { ok: true, source, ms: Date.now() - t0, results: r.length, ...(source === "usda" && key === "DEMO_KEY" ? { note: "Using the shared DEMO_KEY, which allows only about 30 searches an hour." } : {}) } };
    } catch (e) { return { status: 200, body: { ok: false, source, ms: Date.now() - t0, error: String(e.message || e).slice(0, 300) } }; }
  });
  route("GET", "/nutrition/search", async ({ me, q }) => {
    need("write", "prices", me, "look up nutrition");
    const text = String(q.get("q") || "").trim();
    if (text.length < 2) throw fail(400, "q must be at least 2 characters.");
    if (text.length > 100) throw fail(400, "q is too long.");
    const source = q.get("source") || "all";
    if (!["all", "usda", "off"].includes(source)) throw fail(400, "source must be all, usda or off.");
    const s = await loadSettings(), limit = 12, data = [], errors = [];
    const jobs = [];
    if ((source === "all" || source === "usda") && s.usda.enabled) jobs.push(["usda", () => usdaSearch(text, { key: usdaKey(s), limit, branded: q.get("branded") === "true" })]);
    if ((source === "all" || source === "off") && s.off.enabled) jobs.push(["off", () => offSearch(text, { limit })]);
    if (!jobs.length) throw fail(400, "That source is switched off in the nutrition settings.");
    const res = await Promise.allSettled(jobs.map((j) => j[1]()));
    res.forEach((r, i) => { if (r.status === "fulfilled") data.push(...r.value); else errors.push({ source: jobs[i][0], error: String(r.reason && r.reason.message || r.reason).slice(0, 200) }); });
    return { status: 200, body: { data, errors } };
  });
  route("GET", "/nutrition/detail", async ({ me, q }) => {
    need("write", "prices", me, "look up nutrition");
    const id = String(q.get("id") || ""), source = q.get("source");
    if (source !== "usda") return { status: 200, body: { gml: null, ge: null, note: "" } };
    if (!/^\d{1,12}$/.test(id)) throw fail(400, "id must be a USDA food number.");
    const s = await loadSettings();
    try { return { status: 200, body: await usdaDetail(id, { key: usdaKey(s) }) }; } catch (e) { throw fail(502, e.message); }
  });

  /* best guess of per-100 g values for an ingredient name: USDA first (generic foods), then Open Food Facts.
     Used by the recipe importer for ingredients it had to create; the match is shown to the person to check. */
  const words = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  async function lookup(name) {
    const s = await loadSettings(), want = words(name).filter((w) => w.length > 1);
    if (!want.length) return null;
    const pick = (list) => list.filter((f) => { const d = words(f.name + " " + (f.brand || "")); return want.every((t) => d.includes(t)); }).slice(0, 5).sort((x, y) => x.name.length - y.name.length)[0];
    if (s.usda.enabled) {
      try {
        const f = pick(await usdaSearch(name, { key: usdaKey(s), limit: 15, branded: false }));
        if (f) {
          const det = await usdaDetail(f.id, { key: usdaKey(s) }).catch(() => ({}));
          return { name: f.name, db: "USDA", nu: { ...f.nutrition, ...(det.gml ? { gml: det.gml } : {}), ...(det.ge ? { ge: det.ge } : {}), src: { n: f.name.slice(0, 200), db: "usda", id: f.id } } };
        }
      } catch { /* fall through to Open Food Facts */ }
    }
    if (s.off.enabled) {
      try {
        const f = pick(await offSearch(name, { limit: 15 }));
        if (f) return { name: f.name, db: "Open Food Facts", nu: { ...f.nutrition, ...(f.gml ? { gml: f.gml } : {}), src: { n: f.name.slice(0, 200), db: "off", id: f.id } } };
      } catch { /* none */ }
    }
    return null;
  }

  const out = (acc, servings, label) => {
    const per = servings > 0 ? NU.scale(acc, 1 / servings) : null;
    const fmt = (o) => { if (!o) return null; const r = {}; NU.KEYS.forEach((k) => { r[NU.API[k]] = NU.round(k, o[k]); }); return r; };
    return {
      ...label, total: fmt(acc.total), perServing: fmt(per), complete: acc.missing.length === 0 && acc.used > 0, partial: Object.keys(acc.partial).map((k) => NU.API[k]),
      lines: acc.lines, linesWithData: acc.used, missing: acc.missing.map((m) => ({ ingredient: m.name, reason: m.text })),
    };
  };
  /* every recipe reachable through sub-recipe lines, by id */
  const recipeCache = async (items) => {
    const out = {}, todo = (items || []).filter((i) => i && i.t === "r").map((i) => i.rid);
    while (todo.length && Object.keys(out).length < 200) {
      const rid = todo.pop(); if (rid in out || !/^[A-Za-z0-9_-]{1,100}$/.test(String(rid)) || String(rid).startsWith("_")) continue;
      const r = await getDoc(rid); out[rid] = r && Array.isArray(r.items) ? r : null;
      if (out[rid]) for (const i of out[rid].items) if (i && i.t === "r") todo.push(i.rid);
    }
    return out;
  };
  route("GET", "/recipes/{id}/nutrition", async ({ me, params, q }) => {
    need("read", "recipe", me, "read recipes");
    const id = idParam(params[0]); if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || id.startsWith("_")) throw fail(404, "Recipe not found.");
    const d = await getDoc(id); if (!d || !Array.isArray(d.items)) throw fail(404, "Recipe not found.");
    const P = await loadPrices(); fixGroups(P);
    const sv = cnum(d.servings) || 1;
    let target = sv; if (q.has("servings")) { target = Number(q.get("servings")); if (!(target > 0) || target > 1e6) throw fail(400, "servings must be a number above 0."); }
    const rc = await recipeCache(d.items);
    const acc = NU.recipe(d.items, resolver(P), U, target / sv, (rid) => rc[rid] || null, [id]);
    return { status: 200, body: out(acc, target, { recipeId: id, name: d.name || "", servings: sv, targetServings: target, per: "serving", ...(d.ref && d.ref.perServing ? { reference: { from: d.ref.from || "", perServing: Object.fromEntries(Object.entries(d.ref.perServing).map(([k, v]) => [NU.API[k] || k, v])) } } : {}) }) };
  });
  route("GET", "/menu-items/{id}/nutrition", async ({ me, params }) => {
    need("read", "menu", me, "read menu items");
    const M = await loadMenu(), id = idParam(params[0]), m = M.list[id]; if (!m) throw fail(404, "Menu item not found.");
    const P = await loadPrices(); fixGroups(P);
    const rcache = {};
    const recipeOf = async (rid) => rid in rcache ? rcache[rid] : (rcache[rid] = (/^[A-Za-z0-9_-]{1,100}$/.test(String(rid)) && !String(rid).startsWith("_")) ? await getDoc(rid) : null);
    for (const comp of m.items || []) if (comp.t === "r") await recipeOf(comp.rid);
    const rc = await recipeCache((m.items || []).filter((c) => c.t === "r" && rcache[c.rid]).flatMap((c) => rcache[c.rid].items || []));
    const acc = NU.menu(m.items, resolver(P), (rid) => rcache[rid] ? { items: rcache[rid].items, servings: rcache[rid].servings, name: rcache[rid].name } : rc[rid] || null, U);
    return { status: 200, body: out(acc, 1, { menuItemId: id, name: m.name || "", per: "portion" }) };
  });
  return { lookup };
};
module.exports.usdaValues = usdaValues; module.exports.offValues = offValues; module.exports.usdaSearch = usdaSearch; module.exports.offSearch = offSearch; module.exports.usdaDetail = usdaDetail;
