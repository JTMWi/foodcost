/* Nutrition maths, shared by the browser and the server (api.js requires this file), so there is one copy.
   Values are stored per 100 g of an ingredient: {kcal, fat, sat, carb, sugar, fiber, protein, salt, gml, ge, src}.
   gml = grams per ml (turns cups, spoons and litres into grams), ge = grams per piece (turns "each" into grams). */
(function (root, make) { if (typeof module === "object" && module.exports) module.exports = make(); else root.NU = make(); })(this, function () {
  "use strict";
  const FIELDS = [["kcal", "Energy", "kcal", 0], ["fat", "Fat", "g", 1], ["sat", "of which saturates", "g", 1], ["carb", "Carbohydrate", "g", 1], ["sugar", "of which sugars", "g", 1], ["fiber", "Fibre", "g", 1], ["protein", "Protein", "g", 1], ["salt", "Salt", "g", 2]];
  const KEYS = FIELDS.map(f => f[0]);
  /* readable names for the REST API */
  const API = { kcal: "energyKcal", fat: "fat", sat: "saturates", carb: "carbohydrate", sugar: "sugars", fiber: "fibre", protein: "protein", salt: "salt", gml: "gramsPerMl", ge: "gramsPerPiece" };
  const isNum = v => v != null && v !== "" && Number.isFinite(Number(v));
  const has = nu => !!nu && KEYS.some(k => isNum(nu[k]));

  function grams(q, u, nu, U) {
    const d = U[u];
    if (!d || !(q >= 0)) return { why: "unit" };
    if (d[0] === "w") return { g: q * d[1] };
    if (d[0] === "v") { const m = Number(nu && nu.gml); return m > 0 ? { g: q * d[1] * m } : { why: "density" }; }
    const e = Number(nu && nu.ge); return e > 0 ? { g: q * e } : { why: "piece" };
  }
  /* one line: q of unit u of an ingredient with nutrition nu */
  function line(q, u, nu, U) {
    if (!has(nu)) return { why: "data" };
    const g = grams(q, u, nu, U); if (g.why) return g;
    const v = {}; KEYS.forEach(k => { v[k] = isNum(nu[k]) ? Number(nu[k]) * g.g / 100 : null; });
    return { g: g.g, v };
  }
  const WHY = { data: "no nutrition data", unit: "unknown unit", density: "needs grams per ml", piece: "needs grams per piece" };
  const blank = () => ({ total: {}, partial: {}, missing: [], lines: 0, used: 0, grams: 0 });
  function addTo(acc, name, r, q) {
    acc.lines++;
    if (r.why) { acc.missing.push({ name, why: r.why, text: WHY[r.why] }); return; }
    acc.used++; acc.grams += r.g;
    KEYS.forEach(k => { if (r.v[k] == null) acc.partial[k] = true; else acc.total[k] = (acc.total[k] || 0) + r.v[k]; });
  }
  /* items [{n,q,u}] -> totals for the whole recipe times factor. resolve(name) -> nutrition object or null */
  function recipe(items, resolve, U, factor, recipeOf, stack) {
    const acc = blank(), f = factor > 0 ? factor : 1, st = stack || [];
    (items || []).forEach(it => {
      const q = parseFloat(String(it.q == null ? "" : it.q).replace(",", ".")); if (!(q > 0)) return;
      if (it.t === "r") {   /* another recipe: q servings of it */
        const r = recipeOf && !st.includes(it.rid) ? recipeOf(it.rid) : null, nm = (r && r.name) || it.n || "recipe";
        acc.lines++;
        if (!r) { acc.missing.push({ name: nm, why: "data", text: "recipe not found" }); return; }
        const sv = parseFloat(String(r.servings).replace(",", ".")) || 1, sub = recipe(r.items, resolve, U, q * f / sv, recipeOf, [...st, it.rid]);
        if (sub.missing.length && !sub.used) { acc.missing.push({ name: nm, why: "data", text: "no nutrition data" }); return; }
        sub.missing.forEach(m => acc.missing.push({ name: nm + ": " + m.name, why: m.why, text: m.text }));
        acc.used++; acc.grams += sub.grams;
        KEYS.forEach(k => { if (sub.partial[k]) acc.partial[k] = true; if (sub.total[k] != null) acc.total[k] = (acc.total[k] || 0) + sub.total[k]; });
        return;
      }
      const name = String(it.n || "").trim(); if (!name) return;
      addTo(acc, name, line(q * f, String(it.u || "").toLowerCase(), resolve(name), U));
    });
    return acc;
  }
  const scale = (acc, k) => { const o = {}; KEYS.forEach(x => { if (acc.total[x] != null) o[x] = acc.total[x] * k; }); return o; };
  /* menu components [{t,n,rid,q,u}] -> totals for one portion. recipeOf(rid) -> {items, servings} or null */
  function menu(comps, resolve, recipeOf, U) {
    const acc = blank();
    (comps || []).forEach(c => {
      const q = parseFloat(String(c.q == null ? "" : c.q).replace(",", ".")); if (!(q > 0)) return;
      if (c.t === "r") {
        const r = recipeOf(c.rid); if (!r) return;
        const sv = parseFloat(String(r.servings).replace(",", ".")) || 1, sub = recipe(r.items, resolve, U, 1, recipeOf, [c.rid]);
        acc.lines++;
        if (sub.missing.length && !sub.used) { acc.missing.push({ name: r.name || "recipe", why: "data", text: "no nutrition data" }); return; }
        sub.missing.forEach(m => acc.missing.push({ name: (r.name || "recipe") + ": " + m.name, why: m.why, text: m.text }));
        acc.used++;
        KEYS.forEach(k => { if (sub.partial[k]) acc.partial[k] = true; if (sub.total[k] != null) acc.total[k] = (acc.total[k] || 0) + sub.total[k] / sv * q; });
      } else {
        const name = String(c.n || "").trim(); if (!name) return;
        addTo(acc, name, line(q, String(c.u || "").toLowerCase(), resolve(name), U));
      }
    });
    return acc;
  }
  const round = (k, v) => v == null ? null : Math.round(v * (k === "kcal" ? 1 : 10)) / (k === "kcal" ? 1 : 10);
  /* stored -> API object, and back (null when invalid) */
  function toApi(nu) {
    if (!has(nu)) return null;
    const o = { per: "100 g" };
    Object.keys(API).forEach(k => { o[API[k]] = isNum(nu[k]) ? Number(nu[k]) : null; });
    o.source = nu.src ? { name: nu.src.n || "", database: nu.src.db || "", id: nu.src.id || "" } : null;
    return o;
  }
  function fromApi(o) {
    if (o == null) return { nu: null };
    if (typeof o !== "object" || Array.isArray(o)) return { error: "nutrition must be an object or null." };
    const nu = {};
    for (const k of Object.keys(API)) {
      const v = o[API[k]];
      if (v == null || v === "") continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return { error: `nutrition.${API[k]} must be a number of 0 or more.` };
      const max = k === "gml" ? 25 : k === "kcal" ? 1000 : k === "ge" ? 100000 : 100;
      if (v > max) return { error: `nutrition.${API[k]} is too large (max ${max}).` };
      if ((k === "gml" || k === "ge") && v === 0) return { error: `nutrition.${API[k]} must be above 0.` };
      nu[k] = v;
    }
    if (!has(nu)) return { nu: null };
    if (nu.sat != null && nu.fat != null && nu.sat > nu.fat + 0.05) return { error: "nutrition.saturates can't be more than fat." };
    if (nu.sugar != null && nu.carb != null && nu.sugar > nu.carb + 0.05) return { error: "nutrition.sugars can't be more than carbohydrate." };
    if (o.source && typeof o.source === "object") nu.src = { n: String(o.source.name || "").slice(0, 200), db: String(o.source.database || "").slice(0, 40), id: String(o.source.id || "").slice(0, 60) };
    return { nu };
  }
  return { FIELDS, KEYS, API, has, isNum, grams, line, recipe, menu, scale, round, toApi, fromApi, WHY };
});
