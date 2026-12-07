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
  /* one recipe line: { cost, note?, item } */
  function lineCost(P, name, q, u, line, opts) {
    let b = eff(P, name);
    if (!String(name).trim() || !q) return { cost: null, note: "no quantity", item: b };
    if (!b && opts && opts.fallback && line) b = { price: line.price, pq: line.pq, pu: line.pu };
    if (!b) return { cost: null, note: "no price", item: null };
    const r = packCost(q, u, b.price, b.pq, b.pu);
    return { ...r, item: b };
  }
  /* a whole recipe: total, number of lines that could not be costed, and cost per serving */
  function recipeTotals(P, d, opts) {
    let total = 0, bad = 0;
    for (const it of d.items || []) {
      if (!num(it.q)) continue;
      const r = lineCost(P, it.n, num(it.q), it.u, it, opts);
      if (r.cost == null) bad++; else total += r.cost;
    }
    const s = num(d.servings);
    return { total, bad, per: s > 0 ? total / s : null };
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
  return { U, key, num, ppu, eff, packCost, lineCost, recipeTotals, compCost };
});
