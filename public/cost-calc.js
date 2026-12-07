/* Costing maths, shared by the browser and the server (api.js and the modules built on it require this file), so there is
   one copy. A price book P is { book, groups, gidx }: book[key] = { price, pq, pu, ... } (price of a pack of pq pu), groups[id] = { n, def },
   gidx[key of group name] = id. A line that names a group is costed with the group's default item.
   opts.fallback (browser only): when a recipe line's ingredient is not in the price book, use the price saved on the line itself. */
(function (root, make) { if (typeof module === "object" && module.exports) module.exports = make(); else root.COST = make(); })(this, function () {
  "use strict";
  const U = {
    g: ["w", 1], kg: ["w", 1000], oz: ["w", 28.3495], lb: ["w", 453.592],
    ml: ["v", 1], l: ["v", 1000], tsp: ["v", 4.92892], tbsp: ["v", 14.7868], "fl oz": ["v", 29.5735], cup: ["v", 236.588], pt: ["v", 473.176], qt: ["v", 946.353], gal: ["v", 3785.41],
    each: ["c", 1],
  };
  const key = (s) => String(s == null ? "" : s).trim().toLowerCase();
  const num = (s) => { const n = parseFloat(String(s == null ? "" : s).replace(",", ".")); return Number.isFinite(n) ? n : 0; };

  /* price per kg, per litre or per piece of a price item */
  function ppu(b) {
    const p = num(b.price), q = num(b.pq), u = U[b.pu];
    if (!p || !q || !u) return null;
    const t = u[0];
    return { v: (p / (q * u[1])) * (t === "c" ? 1 : 1000), t, l: t === "w" ? "kg" : t === "v" ? "l" : "each", per: t === "w" ? "kg" : t === "v" ? "l" : "each" };
  }
  /* the price item a name stands for: an ingredient, or a group's default item */
  function eff(P, name) {
    const k = key(name);
    if (P.book[k]) return P.book[k];
    const id = P.gidx[k], g = id && P.groups[id];
    return g && P.book[g.def] ? P.book[g.def] : null;
  }
  /* cost of q of unit u bought as price per pack pq pu: a number, or null when it can't be worked out (why: no price, unit unknown, units differ) */
  function packCost(q, u, price, pq, pu) {
    const p = num(price), n = num(pq);
    if (!q || !p || !n || !U[pu]) return { cost: null, note: "no price" };
    if (!U[u]) return { cost: null, note: "unknown unit" };
    if (U[u][0] !== U[pu][0]) return { cost: null, note: "units differ" };
    return { cost: (q * U[u][1]) / (n * U[pu][1]) * p };
  }
  /* yield: the share of what is bought that can be used (peeled, trimmed, cooked). Lines give the amount that is USED;
     the amount bought, and so the cost, is that divided by the yield. Missing, zero or above 100 means 100 %. */
  const yieldOf = (line) => { const y = line ? num(line.y) : 0; return y > 0 && y <= 100 ? y / 100 : 1; };
  /* one recipe line: { cost, note?, item } */
  function lineCost(P, name, q, u, line, opts) {
    let b = eff(P, name);
    if (!String(name).trim() || !q) return { cost: null, note: "no quantity", item: b };
    if (!b && opts && opts.fallback && line) b = { price: line.price, pq: line.pq, pu: line.pu };
    if (!b) return { cost: null, note: "no price", item: null };
    const r = packCost(q, u, b.price, b.pq, b.pu);
    if (r.cost != null) r.cost = r.cost / yieldOf(line);
    return { ...r, item: b };
  }
  /* a recipe that is used as a line of another recipe: { t:"r", rid, q } = q servings of it. Returns { cost, bad, note? } */
  function subCost(P, line, opts, stack) {
    const q = num(line.q), sub = P.recs && P.recs[line.rid];
    if (!line.rid || !sub) return { cost: null, bad: 1, note: "recipe missing" };
    if (stack.includes(line.rid)) return { cost: null, bad: 1, note: "recipe uses itself" };
    const t = recipeTotals(P, sub, opts, stack);
    if (t.per == null) return { cost: null, bad: 1, note: "recipe has no servings" };
    return { cost: t.per * q, bad: t.bad, note: t.bad ? "some lines of that recipe have no usable price" : undefined };
  }
  /* a whole recipe: total, number of lines that could not be costed, and cost per serving.
     P.recs (id -> recipe) lets a line use another recipe. */
  function recipeTotals(P, d, opts, stack) {
    let total = 0, bad = 0;
    const st = [...(stack || []), d.id];
    for (const it of d.items || []) {
      if (!num(it.q)) continue;
      if (it.t === "r") { const r = subCost(P, it, opts, st); if (r.cost == null) bad++; else { total += r.cost; if (r.bad) bad++; } continue; }
      const r = lineCost(P, it.n, num(it.q), it.u, it, opts);
      if (r.cost == null) bad++; else total += r.cost;
    }
    const s = num(d.servings);
    return { total, bad, per: s > 0 ? total / s : null };
  }
  /* every ingredient (price-list key) a recipe uses, also through the recipes it contains */
  function ingredientNames(P, d, stack) {
    const st = [...(stack || []), d.id], out = [];
    for (const it of d.items || []) {
      if (it.t === "r") { const sub = P.recs && P.recs[it.rid]; if (sub && !st.includes(sub.id)) out.push(...ingredientNames(P, sub, st)); }
      else if (String(it.n || "").trim()) out.push(it.n);
    }
    return out;
  }
  /* would putting recipe `rid` into recipe `into` make a loop? */
  function wouldLoop(P, into, rid) {
    if (!rid) return false;
    if (rid === into) return true;
    const sub = P.recs && P.recs[rid];
    return !!sub && (sub.items || []).some((it) => it.t === "r" && wouldLoop(P, into, it.rid));
  }
  /* one menu component ({t:"r", rid, q} or {t:"i", n, q, u}): { v, note?, w? } (v is null when unknown; w = number of recipe lines that could not be costed) */
  function compCost(P, c, recipes, opts) {
    const q = num(c.q);
    if (c.t === "r") {
      if (!c.rid) return { v: null };
      const r = recipes.find((x) => x.id === c.rid);
      if (!r) return { v: null, note: "recipe missing" };
      const t = recipeTotals(P, r, opts);
      if (t.per == null) return { v: null, note: "recipe has no servings" };
      return q ? { v: t.per * q, w: t.bad } : { v: null };
    }
    if (!String(c.n == null ? "" : c.n).trim() || !q) return { v: null };
    const r = lineCost(P, c.n, q, c.u, null, null);
    return r.cost == null ? { v: null, note: r.note } : { v: r.cost };
  }
  return { U, key, num, ppu, eff, packCost, yieldOf, lineCost, subCost, recipeTotals, ingredientNames, wouldLoop, compCost };
});
