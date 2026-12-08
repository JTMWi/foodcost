"use strict";
/* Price history, price changes, price-rise alerts and cost trends. Everything is derived from the change log (history.js, table `changes`):
   nothing is stored twice. A series starts at the value before the oldest remaining log entry (or today's price when nothing was logged).
   Endpoints (all under /api/v1, never for cooks):
     GET /ingredients/{id}/price-history        GET /price-changes?days=30&minPercent=10     GET /price-alerts      PUT /price-alerts/threshold
     GET /recipes/{id}/cost-trend?days=180      GET /menu-items/{id}/cost-trend?days=180 */
const DAY = 86400000;
module.exports = function (c) {
  const COST = require("./public/cost-calc.js");
  const { route, fail, a, need, needCosts, readJson, key, num, r4, idParam, ingKey, recId, menuId, getDoc, loadPrices, loadMenu, allRecipes, fixGroups, recipeTotals, menuCost, ppu, eff } = c;
  const same = (x, y) => num(x.price) === num(y.price) && num(x.pq) === num(y.pq) && String(x.pu || "") === String(y.pu || "") && String(x.vendor || "") === String(y.vendor || "");
  const snap = (b) => ({ price: num(b.price), pq: num(b.pq), pu: b.pu || "", vendor: b.vendor || "" });
  const unitOf = (s) => { const p = ppu(s); return p ? { value: r4(p.v), per: p.per } : null; };

  /* all price-related log entries, oldest first, grouped by ingredient key; renames are followed (delete + add in one batch with equal prices) */
  async function loadSeries() {
    const rows = await a.all("SELECT at, ord, batch, usr, src, op, k, old, new FROM changes WHERE kind = 'ingredient' ORDER BY ord");
    const by = new Map(), delByBatch = new Map();
    for (const r of rows) {
      const o = r.old ? JSON.parse(r.old) : null, n = r.new ? JSON.parse(r.new) : null;
      const e = { at: Number(r.at), user: r.usr, src: r.src, op: r.op, old: o, new: n, batch: r.batch, from: null };
      if (r.op === "delete") { const l = delByBatch.get(r.batch) || []; l.push({ k: r.k, e }); delByBatch.set(r.batch, l); }
      if (r.op === "add") { const m = (delByBatch.get(r.batch) || []).find((d) => d.k !== r.k && n && d.e.old && same(snap(d.e.old), snap(n))); if (m) e.from = m.k; }
      if (!by.has(r.k)) by.set(r.k, []); by.get(r.k).push(e);
    }
    return { by };
  }
  /* points for one ingredient: [{at|null, ...state}] oldest first, ending with the state in the book now */
  function pointsFor(S, k, current, seen = new Set()) {
    if (seen.has(k)) return [];
    seen.add(k);
    const ev = S.by.get(k) || [], pts = [];
    const first = ev[0];
    if (first && first.op === "add" && first.from) { pointsFor(S, first.from, null, seen).forEach((p) => pts.push(p)); }
    else if (first && first.op === "edit" && first.old) pts.push({ at: null, ...snap(first.old), user: "", src: "" });
    for (const e of ev) {
      if (e.op === "delete" || !e.new) continue;
      const s = snap(e.new), last = pts[pts.length - 1];
      if (!last || !same(last, s)) pts.push({ at: e.at, ...s, user: e.user, src: e.src });
    }
    if (current) { const s = snap(current), last = pts[pts.length - 1]; if (!last) pts.push({ at: null, ...s, user: "", src: "" }); else if (!same(last, s)) pts.push({ at: Date.now(), ...s, user: "", src: "unlogged" }); }
    return pts;
  }
  const pt = (p) => ({ at: p.at, price: p.price, packSize: p.pq, unit: p.pu, vendor: p.vendor, unitPrice: unitOf(p), changedBy: p.user || null, source: p.src || null });
  const stateAt = (pts, t) => { let r = pts[0]; for (const p of pts) { if (p.at === null || p.at <= t) r = p; else break; } return r; };
  const pctOf = (from, to) => {
    const fu = unitOf(from), tu = unitOf(to);
    if (fu && tu && fu.per === tu.per && fu.value) return r4(((tu.value - fu.value) / fu.value) * 100);
    return num(from.price) ? r4(((num(to.price) - num(from.price)) / num(from.price)) * 100) : null;
  };

  async function changes(P, S, days) {
    const cut = Date.now() - days * DAY, out = [];
    for (const [k, b] of Object.entries(P.book)) {
      const ev = S.by.get(k) || []; if (!ev.some((e) => e.at >= cut)) continue;
      const pts = pointsFor(S, k, b); if (pts.length < 2) continue;
      const before = pts.filter((p) => p.at === null || p.at < cut), from = before.length ? before[before.length - 1] : pts[0];   // added inside the window: compare with the first price it had
      const inWin = pts.filter((p) => p.at !== null && p.at >= cut && p !== from);
      if (!inWin.length) continue;
      const base = from || null, to = pts[pts.length - 1];
      if (!base) { out.push({ ingredient: b.n, id: k, from: null, to: pt(to), percent: null, firstChange: inWin[0].at, lastChange: inWin[inWin.length - 1].at, isNew: true }); continue; }
      if (same(base, to)) continue;
      out.push({ ingredient: b.n, id: k, from: pt(base), to: pt(to), percent: pctOf(base, to), firstChange: inWin[0].at, lastChange: inWin[inWin.length - 1].at, isNew: pctOf(base, to) === null });
    }
    return out;
  }
  const threshold = async () => { const r = await a.get("SELECT v FROM settings WHERE k = 'price_alert_pct'"); const n = r ? Number(r.v) : 10; return Number.isFinite(n) && n > 0 ? n : 10; };
  const dayParam = (q, def) => { const d = q.has("days") ? Number(q.get("days")) : def; if (!Number.isInteger(d) || d < 1 || d > 3650) throw fail(400, "days must be a whole number from 1 to 3650."); return d; };

  route("GET", "/ingredients/{id}/price-history", async ({ me, params }) => {
    needCosts(me); need("read", "prices", me, "read prices");
    const P = await loadPrices(); fixGroups(P); const k = ingKey(P, params[0]), S = await loadSeries(), pts = pointsFor(S, k, P.book[k]);
    return { status: 200, body: { ingredient: P.book[k].n, id: k, points: pts.map(pt) } };
  });
  route("GET", "/price-changes", async ({ me, q }) => {
    needCosts(me); need("read", "prices", me, "read prices");
    const days = dayParam(q, 30), P = await loadPrices(); fixGroups(P);
    let list = await changes(P, await loadSeries(), days);
    if (q.has("minPercent")) { const m = Number(q.get("minPercent")); if (!Number.isFinite(m)) throw fail(400, "minPercent must be a number."); list = list.filter((x) => x.percent !== null && x.percent >= m); }
    list.sort((x, y) => Math.abs(y.percent == null ? 1e9 : y.percent) - Math.abs(x.percent == null ? 1e9 : x.percent) || x.ingredient.localeCompare(y.ingredient));
    return { status: 200, body: { days, data: list } };
  });
  route("PUT", "/price-alerts/threshold", async ({ me, req }) => {
    if (me.role !== "admin") throw fail(403, "Only admins can change the alert threshold.");
    const b = await readJson(req), v = Number(b.percent);
    if (!Number.isFinite(v) || v <= 0 || v > 1000) throw fail(400, "percent must be a number above 0 and at most 1000.");
    await a.run("INSERT INTO settings (k, v) VALUES ('price_alert_pct', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", [String(v)]);
    return { status: 200, body: { thresholdPercent: v } };
  });
  route("GET", "/price-alerts", async ({ me }) => {
    needCosts(me); need("read", "prices", me, "read prices");
    const th = await threshold(), P = await loadPrices(); fixGroups(P);
    const rises = (await changes(P, await loadSeries(), 30)).filter((x) => !x.isNew && x.percent !== null && x.percent >= th);
    const hit = new Map(rises.map((x) => [x.id, x]));
    const resolve = (name) => { const b = eff(P, name); return b ? key(b.n) : null; };
    const recipes = await allRecipes(), M = await loadMenu(), affR = [];
    for (const r of recipes) { const used = [...new Set(COST.ingredientNames(P, r).map((n) => resolve(n)).filter((k) => k && hit.has(k)))]; if (used.length) affR.push({ id: r.id, name: r.name, ingredients: used.map((k) => hit.get(k).ingredient) }); }
    const rset = new Set(affR.map((r) => r.id)), affM = [];
    for (const m of Object.values(M.list)) {
      const used = new Set();
      for (const l of m.items || []) { if (l.t === "r") { if (rset.has(l.rid)) affR.find((r) => r.id === l.rid).ingredients.forEach((n) => used.add(n)); } else { const k = resolve(l.n); if (k && hit.has(k)) used.add(hit.get(k).ingredient); } }
      if (used.size) affM.push({ id: m.id, name: m.name, ingredients: [...used] });
    }
    return { status: 200, body: { thresholdPercent: th, windowDays: 30, ingredients: rises, recipes: affR, menuItems: affM } };
  });

  /* cost trend: re-cost with the prices that were valid at each date */
  const priceBookAt = (P, S, keys, t) => {
    const book = { ...P.book };
    for (const k of keys) if (P.book[k]) { const pts = pointsFor(S, k, P.book[k]), s = stateAt(pts, t); if (s) book[k] = { ...P.book[k], price: s.price, pq: s.pq, pu: s.pu }; }
    return { ...P, book };
  };
  function usedKeys(P, lines) { return [...new Set(lines.map((n) => { const b = eff(P, n); return b ? key(b.n) : null; }).filter(Boolean))]; }
  async function trend(S, P, keys, days, costAt) {
    const cut = Date.now() - days * DAY, times = new Set([cut]);
    for (const k of keys) for (const e of S.by.get(k) || []) if (e.at > cut) times.add(e.at);
    times.add(Date.now());
    const pts = [...times].sort((x, y) => x - y).map((t) => ({ at: t, ...costAt(priceBookAt(P, S, keys, t)) }));
    return pts.filter((p, i) => i === 0 || i === pts.length - 1 || p.cost !== pts[i - 1].cost);
  }
  route("GET", "/recipes/{id}/cost-trend", async ({ me, params, q }) => {
    needCosts(me); need("read", "recipe", me, "read recipes"); need("read", "prices", me, "read prices");
    const d = await getDoc(recId(params[0])); if (!d) throw fail(404, "Recipe not found.");
    const days = dayParam(q, 180), P = await loadPrices(); fixGroups(P); const S = await loadSeries();
    const names = COST.ingredientNames(P, d), keys = usedKeys(P, names);
    const costAt = (PP) => { const t = recipeTotals(PP, d); return { cost: t.per == null ? null : r4(t.per), incomplete: t.bad > 0 }; };
    const points = await trend(S, P, keys, days, costAt);
    // which ingredient moved the cost most: compare line costs at the start and now
    const first = priceBookAt(P, S, keys, Date.now() - days * DAY), movers = [];
    for (const it of d.items || []) { if (!num(it.q) || !String(it.n || "").trim()) continue; const f = recipeTotals(first, { servings: d.servings, items: [it] }), n = recipeTotals(P, { servings: d.servings, items: [it] }); if (f.per != null && n.per != null && Math.abs(n.per - f.per) > 1e-9) movers.push({ ingredient: it.n, change: r4(n.per - f.per) }); }
    movers.sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
    return { status: 200, body: { recipeId: d.id, name: d.name, days, points, movedMost: movers[0] || null, movers: movers.slice(0, 5) } };
  });
  route("GET", "/menu-items/{id}/cost-trend", async ({ me, params, q }) => {
    needCosts(me); need("read", "menu", me, "read the menu"); need("read", "prices", me, "read prices");
    const M = await loadMenu(), id = menuId(M, params[0]), m = M.list[id], recipes = await allRecipes();
    const days = dayParam(q, 180), P = await loadPrices(); fixGroups(P); const S = await loadSeries();
    const names = []; for (const l of m.items || []) { if (l.t === "r") { const r = recipes.find((x) => x.id === l.rid); if (r) (r.items || []).forEach((i) => names.push(i.n)); } else names.push(l.n); }
    const keys = usedKeys(P, names);
    const costAt = (PP) => { const mc = menuCost(PP, m, M, recipes); return { cost: mc.totalCost, foodCostPercent: mc.foodCostPercent, incomplete: mc.incomplete }; };
    const points = await trend(S, P, keys, days, costAt);
    return { status: 200, body: { menuItemId: id, name: m.name, days, points } };
  });
};
