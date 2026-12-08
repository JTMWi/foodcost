"use strict";
/*
 * foodcost public REST API, version 1 (mounted at /api/v1).
 * It reads and writes the same documents as the web app (_prices, _vendors, _menu and one document per recipe),
 * with the same rules: the same roles, the same costing and the same group handling.
 * Authentication (browser session or personal API token) is done by server.js; this module receives the user.
 */
const crypto = require("crypto");
const { buildSpec } = require("./openapi");
const NUT = require("./public/nutrition-calc.js");

/* ---------- units and numbers (public/cost-calc.js is the one copy, shared with the browser) ---------- */
const COST = require("./public/cost-calc.js");
const ALG = require("./public/allergen-calc.js");
const { U, key, num } = COST;
const r4 = (n) => (n == null ? null : Math.round(n * 10000) / 10000);
const isNumeric = (x) => (typeof x === "number" && Number.isFinite(x)) || (typeof x === "string" && /^\s*-?\d*[.,]?\d+\s*$/.test(x));
const hex = (n) => crypto.randomBytes(n).toString("hex");
const LIM = { name: 120, text: 80, sku: 60, step: 4000, lines: 300, steps: 100, photos: 12, bulk: 1000 };

module.exports = function createApi(env) {
  const { a, fail, send, readJson, readRaw, CAN, sniffImage, IMAGE_MAX, IMG_ID_RE, ID_RE, SEC, hist, dataDir } = env;

  /* ---------- storage ---------- */
  const getDoc = async (id) => { const r = await a.get("SELECT data FROM docs WHERE id = ?", [id]); return r ? JSON.parse(r.data) : null; };
  const putDoc = (id, d) => hist.saveDoc(id, d);
  const loadPrices = async () => { const d = (await getDoc("_prices")) || {}; return { book: d.book || {}, groups: d.groups || {}, gidx: {}, recs: Object.fromEntries((await allRecipes()).map((r) => [r.id, r])) }; }; // recs: recipes that other recipes can contain
  const loadVendors = async () => ({ list: ((await getDoc("_vendors")) || {}).list || {} });
  const loadMenu = async () => { const d = (await getDoc("_menu")) || {}; return { list: Array.isArray(d.list) ? Object.fromEntries(d.list.filter((m) => m && m.id).map((m) => [m.id, m])) : d.list || {}, target: d.target == null ? "30" : String(d.target), vat: d.vat == null ? "0" : String(d.vat) }; };
  const savePrices = async (P) => { fixGroups(P); await putDoc("_prices", { book: P.book, groups: P.groups, updated: Date.now() }); };
  hist.setNormalizer("_prices", (d) => { const P = { book: d.book || {}, groups: d.groups || {}, gidx: {} }; fixGroups(P); return { book: P.book, groups: P.groups }; });
  const saveVendors = (V) => putDoc("_vendors", { list: V.list, updated: Date.now() });
  const saveMenu = (M) => putDoc("_menu", { list: M.list, target: M.target, vat: M.vat, updated: Date.now() });
  const allRecipes = async () => (await a.all("SELECT id, data FROM docs ORDER BY id")).filter((r) => !r.id.startsWith("_")).map((r) => JSON.parse(r.data));

  /* ---------- groups ---------- */
  function fixGroups(P) {
    for (const b of Object.values(P.book)) if (b.gp && !P.groups[b.gp]) delete b.gp;
    for (const id of Object.keys(P.groups)) {
      const g = P.groups[id], mem = Object.entries(P.book).filter(([, b]) => b.gp === id);
      if (!g || !String(g.n || "").trim() || !mem.length) { mem.forEach(([, b]) => { delete b.gp; }); delete P.groups[id]; continue; }
      if (!g.def || !P.book[g.def] || P.book[g.def].gp !== id) g.def = mem.sort((x, y) => String(x[1].n).localeCompare(String(y[1].n)))[0][0];
    }
    P.gidx = {};
    for (const [id, g] of Object.entries(P.groups)) P.gidx[key(g.n)] = id;
  }
  const eff = COST.eff;
  function setGroup(P, k, name, makeDefault) {
    const b = P.book[k], n = String(name == null ? "" : name).trim(), nk = key(n);
    if (!nk) { delete b.gp; return; }
    if (n.length > LIM.name) throw fail(400, "group name is too long");
    if (P.book[nk]) throw fail(409, `"${n}" is already an ingredient name, so it can't be a group name.`);
    let id = P.gidx[nk];
    if (!id) { id = "g" + hex(6); P.groups[id] = { n, def: k }; P.gidx[nk] = id; }
    b.gp = id;
    if (makeDefault) P.groups[id].def = k;
  }

  /* ---------- costing (public/cost-calc.js, shared with the web app) ---------- */
  const ppu = COST.ppu;
  const lineCost = (P, name, q, u, line) => COST.lineCost(P, name, q, u, line, null);
  const recipeTotals = (P, d) => COST.recipeTotals(P, d, null);
  const lineOut = (P, name, q, u, f, line) => {
    const r = lineCost(P, name, q, u, line), b = r.item, g = P.gidx[key(name)] && !P.book[key(name)] ? P.groups[P.gidx[key(name)]] : null;
    return {
      ingredient: String(name), group: g ? g.n : null, costedWith: b ? b.n : null, vendor: b ? b.vendor || "" : null,
      quantity: r4(q * f), unit: u, cost: r.cost == null ? null : r4(r.cost * f), note: r.note || null,
    };
  };

  /* ---------- shapes ---------- */
  const canRead = (kind, me) => CAN.read[kind].includes(me.role);
  const need = (act, kind, me, what) => { if (!CAN[act][kind].includes(me.role)) throw fail(403, `Your role (${me.role}) can't ${what}.`); };
  const needCosts = (me) => { if (me.role === "cook") throw fail(403, "Your role (cook) can't see costs."); };

  function ingOut(P, k, b, me) {
    const g = b.gp && P.groups[b.gp];
    const o = { id: k, name: b.n, category: b.cat || "", group: g ? g.n : null, groupId: g ? b.gp : null, isDefault: !!g && g.def === k, nutrition: NUT.toApi(b.nu), allergens: ALG.toApi(b) };
    if (me.role === "cook") return o;
    const pp = ppu(b);
    return { ...o, price: num(b.price), packSize: num(b.pq), unit: b.pu, vendor: b.vendor || "", sku: b.sku || "", unitPrice: pp ? { value: r4(pp.v), per: pp.per } : null };
  }
  const groupOut = (P, id) => {
    const g = P.groups[id], mem = Object.entries(P.book).filter(([, b]) => b.gp === id).map(([k]) => k).sort();
    return { id, name: g.n, defaultIngredient: g.def, members: mem };
  };
  const vendorOut = (P, k, v) => ({ id: k, name: v.n, contact: v.contact || "", ingredientCount: Object.values(P.book).filter((b) => key(b.vendor) === k).length });
  function recipeOut(d, me) {
    return {
      id: d.id, name: d.name || "", servings: num(d.servings) || null,
      items: (d.items || []).filter((i) => (i.t === "r" ? i.rid : String(i.n || "").trim())).map((i) => i.t === "r"
        ? { recipeId: i.rid, recipe: i.n || "", quantity: num(i.q) }
        : { ingredient: i.n, quantity: num(i.q), unit: i.u, ...(COST.yieldOf(i) < 1 ? { yieldPercent: num(i.y) } : {}) }),
      steps: (d.steps || []).map((s) => ({ text: s.t || "", imageId: s.img || null })),
      photos: (d.photos || []).map((p) => p.id), updatedAt: d.updated || null,
    };
  }
  const vr = (m, M) => { const s = m.vat != null && String(m.vat).trim() !== "" ? num(m.vat) : num(M.vat); return s > 0 ? s : 0; };
  function menuOut(m, M, recipes) {
    return {
      id: m.id, name: m.name || "", category: m.cat || "",
      netPrice: m.price !== "" && m.price != null && num(m.price) ? r4(num(m.price)) : null,
      grossPrice: m.gross !== "" && m.gross != null && num(m.gross) ? r4(num(m.gross)) : null,
      vatPercent: m.vat != null && String(m.vat).trim() !== "" ? num(m.vat) : null,
      targetFoodCostPercent: m.tg != null && String(m.tg).trim() !== "" ? num(m.tg) : null,
      components: (m.items || []).filter((c) => (c.t === "r" ? c.rid : String(c.n || "").trim())).map((c) => c.t === "r"
        ? { type: "recipe", recipeId: c.rid, recipe: (recipes.find((r) => r.id === c.rid) || {}).name || null, quantity: num(c.q) }
        : { type: "ingredient", ingredient: c.n, quantity: num(c.q), unit: c.u }),
      updatedAt: m.updated || null,
    };
  }

  /* ---------- input checks ---------- */
  const str = (v, what, max, req) => {
    if (v == null || v === "") { if (req) throw fail(400, `${what} is required.`); return ""; }
    if (typeof v !== "string") throw fail(400, `${what} must be text.`);
    const t = v.trim();
    if (req && !t) throw fail(400, `${what} is required.`);
    if (t.length > max) throw fail(400, `${what} is too long (max ${max} characters).`);
    return t;
  };
  const posNum = (v, what) => { if (!isNumeric(v) || !(num(v) > 0) || num(v) > 1e9) throw fail(400, `${what} must be a number greater than 0.`); return num(v); };
  const unitOf = (v, what = "unit") => { if (typeof v !== "string" || !U[v.trim().toLowerCase()]) throw fail(400, `${what} must be one of: ${Object.keys(U).join(", ")}.`); return v.trim().toLowerCase(); };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const idParam = (s) => { try { return decodeURIComponent(s); } catch { throw fail(400, "bad id"); } };

  /* ---------- ingredients ---------- */
  function writeIngredient(P, V, existingKey, body, partial) {
    const cur = existingKey ? { ...P.book[existingKey] } : {};
    const g = (f) => (partial || has(body, f)) && has(body, f);
    const out = { ...cur };
    if (g("name") || !existingKey) out.n = str(body.name, "name", LIM.name, true); else if (!partial) throw fail(400, "name is required.");
    if (g("price") || !partial) out.price = String(posNum(body.price, "price")); else if (!existingKey) throw fail(400, "price is required.");
    if (g("packSize") || !partial) out.pq = String(posNum(body.packSize, "packSize")); else if (!existingKey) throw fail(400, "packSize is required.");
    if (g("unit") || !partial) out.pu = unitOf(body.unit); else if (!existingKey) throw fail(400, "unit is required.");
    if (g("category") || !partial) out.cat = str(body.category, "category", LIM.text);
    if (g("vendor") || !partial) out.vendor = str(body.vendor, "vendor", LIM.text);
    if (g("sku") || !partial) out.sku = str(body.sku, "sku", LIM.sku);
    if (!partial) delete out.gp;
    if (has(body, "nutrition")) {
      const r = NUT.fromApi(body.nutrition);
      if (r.error) throw fail(400, r.error);
      if (r.nu) out.nu = r.nu; else delete out.nu;
    }
    if (has(body, "allergens")) {
      const r = ALG.fromApi(body.allergens);
      if (r.error) throw fail(400, r.error);
      if (r.clear) { delete out.al; delete out.am; delete out.dt; } else { out.al = r.al; out.am = r.am; out.dt = r.dt; }
    }
    const nk = key(out.n);
    if (!nk) throw fail(400, "name is required.");
    if (nk !== existingKey && (P.book[nk] || P.gidx[nk])) throw fail(409, P.book[nk] ? `An ingredient named "${out.n}" already exists.` : `"${out.n}" is already a group name.`);
    if (existingKey && nk !== existingKey) {
      delete P.book[existingKey];
      const gr = out.gp && P.groups[out.gp];
      if (gr && gr.def === existingKey) gr.def = nk;
    }
    P.book[nk] = out;
    if (out.vendor) { const vk = key(out.vendor); if (!V.list[vk]) V.list[vk] = { n: out.vendor }; }
    if (g("group") || (!partial && has(body, "group"))) {
      if (body.group !== null && typeof body.group !== "string") throw fail(400, "group must be text or null.");
      setGroup(P, nk, body.group, body.isDefault === true);
    } else if (body.isDefault !== undefined) {
      if (typeof body.isDefault !== "boolean") throw fail(400, "isDefault must be true or false.");
      if (body.isDefault) { if (!out.gp) throw fail(400, "isDefault needs the ingredient to be in a group."); P.groups[out.gp].def = nk; }
    }
    return nk;
  }

  async function renameStock(oldName, newName) {
    const d = await getDoc("_inventory"), from = key(oldName), to = key(newName);
    if (!d || !d.items || !d.items[from] || d.items[to] || from === to) return;
    d.items[to] = d.items[from]; d.stock[to] = d.stock[from] || {}; delete d.items[from]; delete d.stock[from];
    for (const v of Object.values(d.codes || {})) if (v.item === from) v.item = to;
    await putDoc("_inventory", d);
  }
  async function renameRefs(oldName, newName) {
    const ok = key(oldName); let lines = 0, recipes = 0, menus = 0;
    for (const d of await allRecipes()) {
      let ch = false;
      for (const it of d.items || []) if (it.t !== "r" && key(it.n) === ok) { it.n = newName; ch = true; lines++; }
      if (ch) { recipes++; d.updated = Date.now(); await putDoc(d.id, d); }
    }
    const M = await loadMenu(); let mch = false;
    for (const m of Object.values(M.list)) for (const c of m.items || []) if (c.t !== "r" && key(c.n) === ok) { c.n = newName; mch = true; lines++; menus++; }
    if (mch) await saveMenu(M);
    return { lines, recipes, menuItems: menus };
  }

  /* ---------- recipes ---------- */
  async function recipeFrom(body, existing, P, selfId) {
    const o = existing ? { ...existing } : {};
    const partial = !!existing && body.__partial;
    const g = (f) => has(body, f);
    if (g("name") || !partial) o.name = str(body.name, "name", LIM.name, true);
    if (g("servings") || !partial) o.servings = body.servings == null && !g("servings") ? (o.servings || "4") : String(posNum(body.servings, "servings"));
    if (g("items") || !partial) {
      if (!Array.isArray(body.items)) throw fail(400, "items must be a list.");
      if (body.items.length > LIM.lines) throw fail(400, `A recipe can have at most ${LIM.lines} lines.`);
      o.items = body.items.map((it, i) => {
        if (!it || typeof it !== "object") throw fail(400, `items[${i}] must be an object.`);
        if (it.recipeId != null && it.recipeId !== "") {
          const rid = String(it.recipeId), sub = P.recs && P.recs[rid];
          if (!sub) throw fail(400, `items[${i}].recipeId: that recipe doesn't exist.`);
          if (selfId && COST.wouldLoop(P, selfId, rid)) throw fail(400, `items[${i}]: "${sub.name}" contains this recipe, so it can't be used in it (that would be a loop).`);
          return { t: "r", rid, n: sub.name || "", q: String(posNum(it.quantity, `items[${i}].quantity`)), u: "each" };
        }
        const n = str(it.ingredient, `items[${i}].ingredient`, LIM.name, true), b = eff(P, n);
        const line = { n, q: String(posNum(it.quantity, `items[${i}].quantity`)), u: unitOf(it.unit, `items[${i}].unit`), price: b ? b.price : "", pq: b ? b.pq : "", pu: b ? b.pu : "kg" };
        if (it.yieldPercent != null && it.yieldPercent !== "") {
          const y = Number(it.yieldPercent);
          if (!(y > 0 && y <= 100)) throw fail(400, `items[${i}].yieldPercent must be above 0 and at most 100.`);
          if (y < 100) line.y = String(y);
        }
        return line;
      });
      if (!o.items.length) o.items.push({ n: "", q: "", u: "g", price: "", pq: "", pu: "kg" });
    }
    if (g("steps") || !partial) {
      const st = body.steps == null ? [] : body.steps;
      if (!Array.isArray(st) || st.length > LIM.steps) throw fail(400, `steps must be a list of at most ${LIM.steps}.`);
      o.steps = st.map((s, i) => {
        if (!s || typeof s !== "object") throw fail(400, `steps[${i}] must be an object.`);
        const img = s.imageId == null || s.imageId === "" ? "" : String(s.imageId);
        if (img && !IMG_ID_RE.test(img)) throw fail(400, `steps[${i}].imageId is not a picture id.`);
        return { t: str(s.text, `steps[${i}].text`, LIM.step), img };
      });
    }
    if (g("photos") || !partial) {
      const ph = body.photos == null ? [] : body.photos;
      if (!Array.isArray(ph) || ph.length > LIM.photos) throw fail(400, `photos must be a list of at most ${LIM.photos} picture ids.`);
      o.photos = ph.map((id, i) => { if (typeof id !== "string" || !IMG_ID_RE.test(id)) throw fail(400, `photos[${i}] is not a picture id.`); return { id }; });
    }
    const ids = [...new Set([...o.steps.map((s) => s.img).filter(Boolean), ...o.photos.map((p) => p.id)])];
    for (const id of ids) if (!(await a.get("SELECT id FROM images WHERE id = ?", [id]))) throw fail(400, `Picture ${id} doesn't exist. Upload it with POST /images first.`);
    o.updated = Date.now();
    return o;
  }

  /* ---------- menu items ---------- */
  function syncPx(m, f, M) {
    if (f === "n" || f === "g") m.basis = f; else if (!m.basis) m.basis = num(m.price) ? "n" : "g";
    const r = 1 + vr(m, M) / 100;
    if (m.basis === "n") m.gross = num(m.price) ? String(+(num(m.price) * r).toFixed(2)) : "";
    else m.price = num(m.gross) ? String(+(num(m.gross) / r).toFixed(4)) : "";
  }
  function menuFrom(body, existing, M, recipes) {
    const m = existing ? { ...existing } : { id: "m" + hex(6) };
    const partial = !!existing && body.__partial;
    const g = (f) => has(body, f);
    if (g("name") || !partial) m.name = str(body.name, "name", LIM.name, true);
    if (g("category") || !partial) m.cat = str(body.category, "category", LIM.text);
    const pct = (f, what) => { const v = body[f]; if (v == null || v === "") return ""; if (!isNumeric(v) || num(v) < 0 || num(v) > 1000) throw fail(400, `${what} must be a number between 0 and 1000, or null.`); return String(num(v)); };
    if (g("vatPercent") || !partial) m.vat = pct("vatPercent", "vatPercent");
    if (g("targetFoodCostPercent") || !partial) {
      m.tg = pct("targetFoodCostPercent", "targetFoodCostPercent");
      if (m.tg && !(num(m.tg) > 0 && num(m.tg) < 100)) throw fail(400, "targetFoodCostPercent must be above 0 and below 100.");
    }
    if (g("components") || !partial) {
      if (!Array.isArray(body.components)) throw fail(400, "components must be a list.");
      if (body.components.length > LIM.lines) throw fail(400, `A menu item can have at most ${LIM.lines} components.`);
      m.items = body.components.map((c, i) => {
        if (!c || typeof c !== "object") throw fail(400, `components[${i}] must be an object.`);
        const q = String(posNum(c.quantity, `components[${i}].quantity`));
        if (c.type === "recipe") {
          const rid = str(c.recipeId, `components[${i}].recipeId`, 100, true);
          if (!recipes.some((r) => r.id === rid)) throw fail(400, `components[${i}].recipeId: no recipe with that id.`);
          return { t: "r", n: "", rid, q, u: "g" };
        }
        if (c.type !== "ingredient") throw fail(400, `components[${i}].type must be "ingredient" or "recipe".`);
        return { t: "i", n: str(c.ingredient, `components[${i}].ingredient`, LIM.name, true), rid: "", q, u: unitOf(c.unit, `components[${i}].unit`) };
      });
      if (!m.items.length) m.items.push({ t: "i", n: "", rid: "", q: "", u: "g" });
    }
    const netGiven = g("netPrice"), grossGiven = g("grossPrice");
    const price = (v, w) => { if (!isNumeric(v) || num(v) < 0 || num(v) > 1e9) throw fail(400, `${w} must be a number of 0 or more.`); return String(num(v)); };
    if (!existing) { m.price = ""; m.gross = ""; m.basis = ""; }
    if (netGiven && body.netPrice != null) { m.price = price(body.netPrice, "netPrice"); syncPx(m, "n", M); }
    else if (grossGiven && body.grossPrice != null) { m.gross = price(body.grossPrice, "grossPrice"); syncPx(m, "g", M); }
    else if (netGiven || grossGiven || !partial) { m.price = ""; m.gross = ""; m.basis = ""; }
    else if (g("vatPercent") && m.basis) syncPx(m, null, M);
    m.updated = Date.now();
    return m;
  }
  function menuCost(P, m, M, recipes) {
    let tot = 0, issues = 0;
    const comps = (m.items || []).filter((c) => (c.t === "r" ? c.rid : String(c.n || "").trim())).map((c) => {
      const q = num(c.q);
      if (c.t === "r") {
        const r = recipes.find((x) => x.id === c.rid);
        if (!r) { issues++; return { type: "recipe", recipeId: c.rid, recipe: null, quantity: q, cost: null, note: "recipe missing" }; }
        const t = recipeTotals(P, r);
        if (t.per == null) { issues++; return { type: "recipe", recipeId: c.rid, recipe: r.name, quantity: q, cost: null, note: "recipe has no servings" }; }
        if (t.bad) issues++;
        const cost = q ? t.per * q : null;
        if (cost != null) tot += cost;
        return { type: "recipe", recipeId: c.rid, recipe: r.name, quantity: q, cost: r4(cost), note: t.bad ? "some recipe lines have no usable price" : null };
      }
      const l = lineOut(P, c.n, q, c.u, 1);
      if (l.cost == null) issues++; else tot += l.cost;
      return { type: "ingredient", ...l };
    });
    const net = num(m.price), te = num(m.tg) || num(M.target), okT = te > 0 && te < 100, tp = tot && okT ? tot / (te / 100) : 0, v = vr(m, M);
    return {
      id: m.id, name: m.name, components: comps, totalCost: tot ? r4(tot) : null, netPrice: net ? r4(net) : null,
      grossPrice: num(m.gross) ? r4(num(m.gross)) : null, vatPercent: v,
      foodCostPercent: tot && net ? r4((tot / net) * 100) : null, margin: tot && net ? r4(net - tot) : null,
      targetPercent: okT ? te : null, suggestedNetPrice: tp ? r4(tp) : null, suggestedGrossPrice: tp ? r4(tp * (1 + v / 100)) : null,
      meetsTarget: tp && net ? net >= tp - 0.005 : null, incomplete: issues > 0,
    };
  }

  /* ---------- paging and filters ---------- */
  function paging(q) {
    let limit = q.has("limit") ? Number(q.get("limit")) : 50, offset = q.has("offset") ? Number(q.get("offset")) : 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw fail(400, "limit must be a whole number from 1 to 200.");
    if (!Number.isInteger(offset) || offset < 0) throw fail(400, "offset must be a whole number of 0 or more.");
    return { limit, offset };
  }
  const page = (q, arr) => { const { limit, offset } = paging(q); return { data: arr.slice(offset, offset + limit), total: arr.length, limit, offset }; };
  const cmp = (x, y) => String(x).localeCompare(String(y), undefined, { sensitivity: "base" });

  /* ---------- routes ---------- */
  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp("^" + pattern.replace(/\{(\w+)\}/g, "([^/]+)") + "$"), fn });

  route("GET", "/me", async ({ me, scope, tokenName }) => ({ status: 200, body: { id: me.id, username: me.username, name: me.name, role: me.role, scope, token: tokenName || null } }));

  /* ingredients */
  route("GET", "/ingredients", async ({ me, q }) => {
    need("read", "prices", me, "read ingredients");
    const P = await loadPrices(); fixGroups(P);
    const s = key(q.get("q")), ven = q.get("vendor"), cat = q.get("category"), grp = q.get("group"), sort = q.get("sort") || "name";
    if (!["name", "vendor", "category", "price"].includes(sort)) throw fail(400, "sort must be name, vendor, category or price.");
    let es = Object.entries(P.book).filter(([, b]) => {
      if (s && !(key(b.n).includes(s) || key(b.sku).includes(s))) return false;
      if (ven != null && ven !== "") { if (me.role === "cook") return false; if (ven === "-" ? key(b.vendor) : key(b.vendor) !== key(ven)) return false; }
      if (cat != null && cat !== "" && key(b.cat) !== key(cat)) return false;
      if (grp != null && grp !== "") { const gr = b.gp && P.groups[b.gp]; if (grp === "-" ? gr : !gr || key(gr.n) !== key(grp)) return false; }
      return true;
    });
    const pv = (b) => (ppu(b) || { v: Infinity }).v;
    es.sort((x, y) => sort === "price" && me.role !== "cook" ? pv(x[1]) - pv(y[1]) || cmp(x[1].n, y[1].n) : sort === "vendor" && me.role !== "cook" ? cmp(x[1].vendor || "", y[1].vendor || "") || cmp(x[1].n, y[1].n) : sort === "category" ? cmp(x[1].cat || "", y[1].cat || "") || cmp(x[1].n, y[1].n) : cmp(x[1].n, y[1].n));
    const pg = page(q, es);
    return { status: 200, body: { ...pg, data: pg.data.map(([k, b]) => ingOut(P, k, b, me)) } };
  });
  route("POST", "/ingredients", async ({ me, req }) => {
    need("write", "prices", me, "change ingredients");
    const body = await readJson(req), P = await loadPrices(), V = await loadVendors(); fixGroups(P);
    const k = writeIngredient(P, V, null, body, false);
    await savePrices(P); await saveVendors(V);
    return { status: 201, body: ingOut(P, k, P.book[k], me), headers: { Location: "/api/v1/ingredients/" + encodeURIComponent(k) } };
  });
  route("POST", "/ingredients/bulk", async ({ me, req }) => {
    need("write", "prices", me, "change ingredients");
    const body = await readJson(req);
    if (!Array.isArray(body.ingredients) || !body.ingredients.length || body.ingredients.length > LIM.bulk) throw fail(400, `ingredients must be a list of 1 to ${LIM.bulk} objects.`);
    const P = await loadPrices(), V = await loadVendors(); fixGroups(P);
    let created = 0, updated = 0; const errors = [];
    body.ingredients.forEach((it, index) => {
      try {
        if (!it || typeof it !== "object") throw fail(400, "must be an object");
        const k = key(it.name), ex = k && P.book[k] ? k : null;
        if (ex) { writeIngredient(P, V, ex, it, true); updated++; } else { writeIngredient(P, V, null, it, false); created++; }
      } catch (e) { if (!e.status) throw e; errors.push({ index, name: it && it.name != null ? String(it.name) : null, error: e.message }); }
    });
    await savePrices(P); await saveVendors(V);
    return { status: 200, body: { created, updated, failed: errors.length, errors } };
  });
  const ingKey = (P, raw) => { const k = key(idParam(raw)); if (!P.book[k]) throw fail(404, "Ingredient not found."); return k; };
  route("GET", "/ingredients/{id}", async ({ me, params }) => {
    need("read", "prices", me, "read ingredients");
    const P = await loadPrices(); fixGroups(P); const k = ingKey(P, params[0]);
    return { status: 200, body: ingOut(P, k, P.book[k], me) };
  });
  const upsertIng = (partial) => async ({ me, req, params, q }) => {
    need("write", "prices", me, "change ingredients");
    const body = await readJson(req), P = await loadPrices(), V = await loadVendors(); fixGroups(P);
    const want = key(idParam(params[0])), ex = P.book[want] ? want : null;
    if (!ex && partial) throw fail(404, "Ingredient not found.");
    if (!ex && key(body.name) !== want) throw fail(400, "To create an ingredient with PUT, name must match the id in the URL.");
    const oldName = ex ? P.book[ex].n : null;
    const k = writeIngredient(P, V, ex, body, partial);
    await savePrices(P); await saveVendors(V);
    let refs = null;
    if (ex && P.book[k].n !== oldName) await renameStock(oldName, P.book[k].n);
    if (ex && P.book[k].n !== oldName && q.get("updateReferences") !== "false") refs = await renameRefs(oldName, P.book[k].n);
    return { status: ex ? 200 : 201, body: { ...ingOut(P, k, P.book[k], me), ...(refs ? { updatedReferences: refs } : {}) }, headers: ex ? {} : { Location: "/api/v1/ingredients/" + encodeURIComponent(k) } };
  };
  route("PUT", "/ingredients/{id}", upsertIng(false));
  route("PATCH", "/ingredients/{id}", upsertIng(true));
  route("DELETE", "/ingredients/{id}", async ({ me, params }) => {
    need("remove", "prices", me, "delete ingredients");
    const P = await loadPrices(); fixGroups(P); const k = ingKey(P, params[0]);
    delete P.book[k]; await savePrices(P);
    return { status: 204 };
  });

  /* groups */
  route("GET", "/groups", async ({ me, q }) => {
    need("read", "prices", me, "read groups");
    const P = await loadPrices(); fixGroups(P); const s = key(q.get("q"));
    const ids = Object.keys(P.groups).filter((id) => !s || key(P.groups[id].n).includes(s)).sort((x, y) => cmp(P.groups[x].n, P.groups[y].n));
    const pg = page(q, ids);
    return { status: 200, body: { ...pg, data: pg.data.map((id) => groupOut(P, id, me)) } };
  });
  const groupFrom = (P, id, body, partial) => {
    const exists = !!id;
    if (!exists) id = "g" + hex(6);
    const g = P.groups[id] || { n: "", def: "" };
    if (has(body, "name") || !partial) {
      const n = str(body.name, "name", LIM.name, true), nk = key(n);
      if (P.book[nk]) throw fail(409, `"${n}" is already an ingredient name, so it can't be a group name.`);
      if (P.gidx[nk] && P.gidx[nk] !== id) throw fail(409, `A group named "${n}" already exists.`);
      if (exists) delete P.gidx[key(g.n)];
      g.n = n; P.gidx[nk] = id;
    }
    P.groups[id] = g;
    if (has(body, "members") || !partial) {
      if (!Array.isArray(body.members)) throw fail(400, "members must be a list of ingredient ids.");
      const mem = body.members.map((m, i) => { const k = key(m); if (!P.book[k]) throw fail(400, `members[${i}]: no ingredient "${m}".`); return k; });
      for (const b of Object.values(P.book)) if (b.gp === id) delete b.gp;
      mem.forEach((k) => { P.book[k].gp = id; });
      if (!mem.length) throw fail(400, "A group needs at least one member.");
      if (!g.def || !mem.includes(g.def)) g.def = mem[0];
    }
    if (has(body, "defaultIngredient") && body.defaultIngredient != null) {
      const k = key(body.defaultIngredient);
      if (!P.book[k] || P.book[k].gp !== id) throw fail(400, "defaultIngredient must be a member of the group.");
      g.def = k;
    }
    return id;
  };
  route("POST", "/groups", async ({ me, req }) => {
    need("write", "prices", me, "change groups");
    const body = await readJson(req), P = await loadPrices(); fixGroups(P);
    const id = groupFrom(P, null, body, false); await savePrices(P);
    return { status: 201, body: groupOut(P, id, me), headers: { Location: "/api/v1/groups/" + id } };
  });
  const grpId = (P, raw) => { const id = idParam(raw); if (!P.groups[id]) throw fail(404, "Group not found."); return id; };
  route("GET", "/groups/{id}", async ({ me, params }) => {
    need("read", "prices", me, "read groups");
    const P = await loadPrices(); fixGroups(P);
    return { status: 200, body: groupOut(P, grpId(P, params[0]), me) };
  });
  const updGroup = (partial) => async ({ me, req, params, q }) => {
    need("write", "prices", me, "change groups");
    const body = await readJson(req), P = await loadPrices(); fixGroups(P);
    const id = grpId(P, params[0]), old = P.groups[id].n;
    groupFrom(P, id, body, partial); await savePrices(P);
    let refs = null;
    if (P.groups[id].n !== old && q.get("updateReferences") !== "false") refs = await renameRefs(old, P.groups[id].n);
    return { status: 200, body: { ...groupOut(P, id, me), ...(refs ? { updatedReferences: refs } : {}) } };
  };
  route("PUT", "/groups/{id}", updGroup(false));
  route("PATCH", "/groups/{id}", updGroup(true));
  route("DELETE", "/groups/{id}", async ({ me, params }) => {
    need("remove", "prices", me, "delete groups");
    const P = await loadPrices(); fixGroups(P); const id = grpId(P, params[0]);
    for (const b of Object.values(P.book)) if (b.gp === id) delete b.gp;
    delete P.groups[id]; await savePrices(P);
    return { status: 204 };
  });
  route("POST", "/groups/{id}/apply", async ({ me, params }) => {
    need("write", "recipe", me, "change recipes"); need("write", "menu", me, "change menu items");
    const P = await loadPrices(); fixGroups(P); const id = grpId(P, params[0]), g = P.groups[id];
    const mine = (name) => { const b = P.book[key(name)]; return b && b.gp === id; };
    let lines = 0, recipes = 0, menus = 0;
    for (const d of await allRecipes()) {
      let ch = false;
      for (const it of d.items || []) if (it.t !== "r" && it.n && mine(it.n)) { it.n = g.n; const b = eff(P, g.n); if (b) { it.price = b.price; it.pq = b.pq; it.pu = b.pu; } ch = true; lines++; }
      if (ch) { recipes++; d.updated = Date.now(); await putDoc(d.id, d); }
    }
    const M = await loadMenu(); let mch = false;
    for (const m of Object.values(M.list)) { let c1 = false; for (const c of m.items || []) if (c.t !== "r" && c.n && mine(c.n)) { c.n = g.n; c1 = true; lines++; } if (c1) { menus++; mch = true; } }
    if (mch) await saveMenu(M);
    return { status: 200, body: { updatedLines: lines, updatedRecipes: recipes, updatedMenuItems: menus } };
  });

  /* vendors */
  route("GET", "/vendors", async ({ me, q }) => {
    need("read", "vendors", me, "read vendors");
    const P = await loadPrices(), V = await loadVendors(), s = key(q.get("q"));
    const es = Object.entries(V.list).filter(([, v]) => !s || key(v.n).includes(s)).sort((x, y) => cmp(x[1].n, y[1].n));
    const pg = page(q, es);
    return { status: 200, body: { ...pg, data: pg.data.map(([k, v]) => vendorOut(P, k, v)) } };
  });
  const vendorFrom = (V, ex, body, partial) => {
    const v = ex ? { ...V.list[ex] } : {};
    if (has(body, "name") || !partial) v.n = str(body.name, "name", LIM.name, true);
    if (has(body, "contact") || !partial) v.contact = str(body.contact, "contact", 200);
    const nk = key(v.n);
    if (nk !== ex && V.list[nk]) throw fail(409, `A vendor named "${v.n}" already exists.`);
    return { v, nk };
  };
  route("POST", "/vendors", async ({ me, req }) => {
    need("write", "vendors", me, "change vendors");
    const body = await readJson(req), V = await loadVendors(), P = await loadPrices();
    const { v, nk } = vendorFrom(V, null, body, false); V.list[nk] = v; await saveVendors(V);
    return { status: 201, body: vendorOut(P, nk, v), headers: { Location: "/api/v1/vendors/" + encodeURIComponent(nk) } };
  });
  const vendKey = (V, raw) => { const k = key(idParam(raw)); if (!V.list[k]) throw fail(404, "Vendor not found."); return k; };
  route("GET", "/vendors/{id}", async ({ me, params }) => {
    need("read", "vendors", me, "read vendors");
    const V = await loadVendors(), P = await loadPrices(), k = vendKey(V, params[0]);
    return { status: 200, body: vendorOut(P, k, V.list[k]) };
  });
  const updVendor = (partial) => async ({ me, req, params }) => {
    need("write", "vendors", me, "change vendors");
    const body = await readJson(req), V = await loadVendors(), P = await loadPrices(), k = vendKey(V, params[0]);
    const { v, nk } = vendorFrom(V, k, body, partial);
    if (nk !== k) delete V.list[k];
    V.list[nk] = v;
    for (const b of Object.values(P.book)) if (key(b.vendor) === k) b.vendor = v.n;
    await saveVendors(V); await savePrices(P);
    return { status: 200, body: vendorOut(P, nk, v) };
  };
  route("PUT", "/vendors/{id}", updVendor(false));
  route("PATCH", "/vendors/{id}", updVendor(true));
  route("DELETE", "/vendors/{id}", async ({ me, params }) => {
    need("remove", "vendors", me, "delete vendors");
    const V = await loadVendors(), P = await loadPrices(), k = vendKey(V, params[0]);
    for (const b of Object.values(P.book)) if (key(b.vendor) === k) b.vendor = "";
    delete V.list[k]; await saveVendors(V); await savePrices(P);
    return { status: 204 };
  });

  /* recipes */
  route("GET", "/recipes", async ({ me, q }) => {
    need("read", "recipe", me, "read recipes");
    const s = key(q.get("q")), ing = key(q.get("ingredient"));
    const rs = (await allRecipes()).filter((r) => (!s || key(r.name).includes(s)) && (!ing || (r.items || []).some((i) => i.t !== "r" && key(i.n) === ing))).sort((x, y) => cmp(x.name || "", y.name || ""));
    const pg = page(q, rs);
    return { status: 200, body: { ...pg, data: pg.data.map((r) => recipeOut(r, me)) } };
  });
  const recId = (raw) => { const id = idParam(raw); if (!ID_RE.test(id) || id.startsWith("_")) throw fail(404, "Recipe not found."); return id; };
  route("POST", "/recipes", async ({ me, req }) => {
    need("write", "recipe", me, "add recipes");
    const body = await readJson(req), P = await loadPrices(); fixGroups(P);
    const d = await recipeFrom(body, null, P, null);
    d.id = "r" + hex(6); await putDoc(d.id, d);
    return { status: 201, body: recipeOut(d, me), headers: { Location: "/api/v1/recipes/" + d.id } };
  });
  route("GET", "/recipes/{id}", async ({ me, params }) => {
    need("read", "recipe", me, "read recipes");
    const d = await getDoc(recId(params[0])); if (!d) throw fail(404, "Recipe not found.");
    return { status: 200, body: recipeOut(d, me) };
  });
  const updRecipe = (partial) => async ({ me, req, params }) => {
    need("write", "recipe", me, "change recipes");
    const id = recId(params[0]), body = await readJson(req), P = await loadPrices(); fixGroups(P);
    const ex = await getDoc(id);
    if (!ex && partial) throw fail(404, "Recipe not found.");
    if (partial) body.__partial = true;
    const d = await recipeFrom(body, ex, P, id); d.id = id; await putDoc(id, d);
    return { status: ex ? 200 : 201, body: recipeOut(d, me), headers: ex ? {} : { Location: "/api/v1/recipes/" + id } };
  };
  route("PUT", "/recipes/{id}", updRecipe(false));
  route("PATCH", "/recipes/{id}", updRecipe(true));
  route("DELETE", "/recipes/{id}", async ({ me, params }) => {
    need("remove", "recipe", me, "delete recipes");
    const id = recId(params[0]); if (!(await getDoc(id))) throw fail(404, "Recipe not found.");
    await hist.removeDoc(id);
    return { status: 204 };
  });
  route("GET", "/recipes/{id}/cost", async ({ me, params, q }) => {
    needCosts(me); need("read", "recipe", me, "read recipes");
    const d = await getDoc(recId(params[0])); if (!d) throw fail(404, "Recipe not found.");
    const P = await loadPrices(); fixGroups(P);
    const base = num(d.servings), want = q.has("servings") ? Number(q.get("servings")) : base;
    if (!(want > 0)) throw fail(400, "servings must be a number greater than 0.");
    const f = base > 0 ? want / base : 1;
    let total = 0, issues = 0;
    const lines = (d.items || []).filter((i) => (i.t === "r" ? i.rid : String(i.n || "").trim())).map((i) => {
      if (i.t === "r") {
        const s = COST.subCost(P, i, null, [d.id]), cost = s.cost == null ? null : s.cost * f;
        if (cost == null || s.bad) issues++; if (cost != null) total += cost;
        return { recipeId: i.rid, recipe: (P.recs[i.rid] || {}).name || i.n || null, quantity: r4(num(i.q) * f), cost: r4(cost), note: s.note || null };
      }
      const l = lineOut(P, i.n, num(i.q), i.u, f, i);
      if (COST.yieldOf(i) < 1) l.yieldPercent = num(i.y);
      if (l.cost == null) issues++; else total += l.cost;
      return l;
    });
    return { status: 200, body: { recipeId: d.id, name: d.name, servings: base || null, targetServings: want, factor: r4(f), lines, totalCost: r4(total), costPerServing: want > 0 ? r4(total / want) : null, incomplete: issues > 0 } };
  });

  /* menu items */
  route("GET", "/menu-items", async ({ me, q }) => {
    need("read", "menu", me, "read menu items");
    const M = await loadMenu(), rs = await allRecipes(), s = key(q.get("q")), cat = q.get("category");
    const es = Object.values(M.list).filter((m) => (!s || key(m.name).includes(s)) && (!cat || key(m.cat) === key(cat))).sort((x, y) => cmp(x.name || "", y.name || ""));
    const pg = page(q, es);
    return { status: 200, body: { ...pg, data: pg.data.map((m) => menuOut(m, M, rs)) } };
  });
  route("POST", "/menu-items", async ({ me, req }) => {
    need("write", "menu", me, "change menu items");
    const body = await readJson(req), M = await loadMenu(), rs = await allRecipes();
    const m = menuFrom(body, null, M, rs); M.list[m.id] = m; await saveMenu(M);
    return { status: 201, body: menuOut(m, M, rs), headers: { Location: "/api/v1/menu-items/" + m.id } };
  });
  const menuId = (M, raw) => { const id = idParam(raw); if (!M.list[id]) throw fail(404, "Menu item not found."); return id; };
  route("GET", "/menu-items/{id}", async ({ me, params }) => {
    need("read", "menu", me, "read menu items");
    const M = await loadMenu(), rs = await allRecipes();
    return { status: 200, body: menuOut(M.list[menuId(M, params[0])], M, rs) };
  });
  const updMenu = (partial) => async ({ me, req, params }) => {
    need("write", "menu", me, "change menu items");
    const body = await readJson(req), M = await loadMenu(), rs = await allRecipes(), id = idParam(params[0]), ex = M.list[id];
    if (!ex && partial) throw fail(404, "Menu item not found.");
    if (!ex && !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw fail(400, "invalid id");
    if (partial) body.__partial = true;
    const m = menuFrom(body, ex, M, rs); m.id = id; M.list[id] = m; await saveMenu(M);
    return { status: ex ? 200 : 201, body: menuOut(m, M, rs), headers: ex ? {} : { Location: "/api/v1/menu-items/" + id } };
  };
  route("PUT", "/menu-items/{id}", updMenu(false));
  route("PATCH", "/menu-items/{id}", updMenu(true));
  route("DELETE", "/menu-items/{id}", async ({ me, params }) => {
    need("remove", "menu", me, "delete menu items");
    const M = await loadMenu(), id = menuId(M, params[0]); delete M.list[id]; await saveMenu(M);
    return { status: 204 };
  });
  route("GET", "/menu-items/{id}/cost", async ({ me, params }) => {
    needCosts(me); need("read", "menu", me, "read menu items");
    const M = await loadMenu(), P = await loadPrices(), rs = await allRecipes(); fixGroups(P);
    return { status: 200, body: menuCost(P, M.list[menuId(M, params[0])], M, rs) };
  });
  route("GET", "/menu-settings", async ({ me }) => {
    need("read", "menu", me, "read menu settings");
    const M = await loadMenu();
    return { status: 200, body: { defaultVatPercent: num(M.vat), defaultTargetFoodCostPercent: num(M.target) } };
  });
  route("PUT", "/menu-settings", async ({ me, req }) => {
    need("write", "menu", me, "change menu settings");
    const body = await readJson(req), M = await loadMenu();
    if (has(body, "defaultVatPercent")) { if (!isNumeric(body.defaultVatPercent) || num(body.defaultVatPercent) < 0 || num(body.defaultVatPercent) > 1000) throw fail(400, "defaultVatPercent must be a number from 0 to 1000."); M.vat = String(num(body.defaultVatPercent)); }
    if (has(body, "defaultTargetFoodCostPercent")) { if (!isNumeric(body.defaultTargetFoodCostPercent) || !(num(body.defaultTargetFoodCostPercent) > 0 && num(body.defaultTargetFoodCostPercent) < 100)) throw fail(400, "defaultTargetFoodCostPercent must be above 0 and below 100."); M.target = String(num(body.defaultTargetFoodCostPercent)); }
    await saveMenu(M);
    return { status: 200, body: { defaultVatPercent: num(M.vat), defaultTargetFoodCostPercent: num(M.target) } };
  });

  /* stateless calculator */
  route("POST", "/cost", async ({ me, req }) => {
    needCosts(me); need("read", "prices", me, "read prices");
    const body = await readJson(req);
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > LIM.lines) throw fail(400, `items must be a list of 1 to ${LIM.lines} lines.`);
    const P = await loadPrices(); fixGroups(P);
    let total = 0, issues = 0;
    const lines = body.items.map((it, i) => {
      if (!it || typeof it !== "object") throw fail(400, `items[${i}] must be an object.`);
      const l = lineOut(P, str(it.ingredient, `items[${i}].ingredient`, LIM.name, true), posNum(it.quantity, `items[${i}].quantity`), unitOf(it.unit, `items[${i}].unit`), 1);
      if (l.cost == null) issues++; else total += l.cost;
      return l;
    });
    const sv = body.servings == null ? null : posNum(body.servings, "servings");
    return { status: 200, body: { lines, totalCost: r4(total), servings: sv, costPerServing: sv ? r4(total / sv) : null, incomplete: issues > 0 } };
  });

  /* export */
  route("GET", "/export", async ({ me }) => {
    needCosts(me);
    for (const k of ["prices", "vendors", "recipe", "menu"]) need("read", k, me, "export everything");
    const P = await loadPrices(), V = await loadVendors(), M = await loadMenu(), rs = await allRecipes(); fixGroups(P);
    return { status: 200, body: {
      format: "foodcost-export", version: 1, exportedAt: new Date().toISOString(),
      ingredients: Object.entries(P.book).map(([k, b]) => ingOut(P, k, b, me)).sort((x, y) => cmp(x.name, y.name)),
      groups: Object.keys(P.groups).map((id) => groupOut(P, id, me)).sort((x, y) => cmp(x.name, y.name)),
      vendors: Object.entries(V.list).map(([k, v]) => vendorOut(P, k, v)).sort((x, y) => cmp(x.name, y.name)),
      recipes: rs.map((r) => recipeOut(r, me)).sort((x, y) => cmp(x.name, y.name)),
      menuItems: Object.values(M.list).map((m) => menuOut(m, M, rs)).sort((x, y) => cmp(x.name, y.name)),
      menuSettings: { defaultVatPercent: num(M.vat), defaultTargetFoodCostPercent: num(M.target) },
    } };
  });

  /* pictures */
  route("POST", "/images", async ({ me, req }) => {
    need("write", "recipe", me, "add pictures");
    const buf = await readRaw(req, IMAGE_MAX), mime = sniffImage(buf);
    if (!mime) throw fail(400, "That file isn't a JPEG, PNG or WebP picture.");
    const id = hex(12);
    await a.run("INSERT INTO images (id, mime, size, data, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [id, mime, buf.length, buf, me.id === "open" ? null : me.id, Date.now()]);
    return { status: 201, body: { id, mime, size: buf.length, url: "/api/v1/images/" + id }, headers: { Location: "/api/v1/images/" + id } };
  });
  route("GET", "/images/{id}", async ({ me, params, res }) => {
    need("read", "recipe", me, "view pictures");
    if (!IMG_ID_RE.test(params[0])) throw fail(404, "Picture not found.");
    const row = await a.get("SELECT mime, data FROM images WHERE id = ?", [params[0]]);
    if (!row) throw fail(404, "Picture not found.");
    const data = Buffer.from(row.data);
    res.writeHead(200, { "Content-Type": row.mime, "Content-Length": data.length, "Cache-Control": "private, max-age=3600", ...SEC });
    res.end(data);
    return { handled: true };
  });

  /* nutrition */
  const nutrition = require("./nutrition")({ route, fail, readJson, need, key, num, getDoc, putDoc, loadPrices, loadMenu, fixGroups, eff, U, idParam });

  /* allergens and dietary tags */
  require("./allergen")({ route, fail, need, key, getDoc, loadPrices, loadMenu, allRecipes, fixGroups, eff, idParam });

  /* recipe import (Mealie and web pages) */
  require("./reports")({ SEC, route, fail, need, needCosts, r4, loadPrices, loadMenu, allRecipes, fixGroups, recipeTotals, menuCost, eff });
  require("./pricehist")({ route, fail, a, need, needCosts, readJson, key, num, r4, idParam, ingKey, recId, menuId, getDoc, loadPrices, loadMenu, allRecipes, fixGroups, recipeTotals, menuCost, ppu, eff });
  require("./invoice")({ route, fail, a, need, readJson, readRaw, key, num, r4, getDoc, putDoc, loadPrices, loadMenu, allRecipes, fixGroups, recipeTotals, menuCost, ppu, eff, hist, U, SEC, dataDir });
  require("./importer")({ hist, route, fail, readJson, need, key, getDoc, putDoc, loadPrices, fixGroups, eff, U, allRecipes, a, sniffImage, IMAGE_MAX, nutrition });

  /* inventory */
  require("./inventory")({ route, fail, readJson, need, key, num, r4, str, idParam, has, isNumeric, getDoc, putDoc, loadPrices, loadVendors, fixGroups, eff,
    allRecipes, page, cmp, U, writeIngredient, savePrices, saveVendors });

  /* ---------- entry point ---------- */
  let spec = null;
  async function handle(req, res, p, ctx) {
    const sub = p.slice("/api/v1".length) || "/";
    if (sub === "/openapi.json") {
      if (req.method !== "GET") throw fail(405, "method not allowed");
      spec = spec || buildSpec({ U: Object.keys(U) });
      return send(res, 200, spec);
    }
    const q = new URL(req.url, "http://localhost").searchParams;
    let pathMatched = false;
    for (const r of routes) {
      const m = r.re.exec(sub);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      const out = await r.fn({ ...ctx, req, res, q, params: m.slice(1) });
      if (out && out.handled) return;
      const extra = out.headers || {};
      return send(res, out.status, out.status === 204 ? null : out.body, extra);
    }
    if (pathMatched) throw fail(405, "That method isn't supported on this path.");
    throw fail(404, "No such endpoint. See /api-docs.");
  }
  /* Saving only what changed in the price list (the page's own save). patch = { set:{key:{was,now}}, del:{key:was}, gset:{id:{was,now}}, gdel:{id:was} }.
     Each entry carries the value the page loaded; when the stored value is different, someone else changed that ingredient or group
     and nothing is applied. Two people changing different ingredients therefore never clash. */
  const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]])) : x));
  function applyPricePatch(d, patch) {
    const book = { ...(d.book || {}) }, groups = { ...(d.groups || {}) }, bad = [], cur = { book: {}, groups: {} };
    const sets = (patch.set && typeof patch.set === "object") ? patch.set : {}, dels = (patch.del && typeof patch.del === "object") ? patch.del : {};
    const gsets = (patch.gset && typeof patch.gset === "object") ? patch.gset : {}, gdels = (patch.gdel && typeof patch.gdel === "object") ? patch.gdel : {};
    const same = (stored, was) => stable(stored === undefined ? null : stored) === stable(was === undefined ? null : was);
    for (const [k, e] of Object.entries(sets)) if (!e || typeof e !== "object" || !e.now || typeof e.now !== "object") throw fail(400, "Each change needs the new value.");
    for (const [k, e] of Object.entries(sets)) if (!same(book[k], e.was)) { bad.push(k); cur.book[k] = book[k] || null; }
    for (const [k, w] of Object.entries(dels)) if (!same(book[k], w)) { bad.push(k); cur.book[k] = book[k] || null; }
    for (const [id, e] of Object.entries(gsets)) if (!e || typeof e !== "object" || !e.now || !same(groups[id], e.was)) { bad.push("group " + (((groups[id] || (e && e.was) || (e && e.now)) || {}).n || id)); cur.groups[id] = groups[id] || null; }
    for (const [id, w] of Object.entries(gdels)) if (!same(groups[id], w)) { bad.push("group " + ((groups[id] || w || {}).n || id)); cur.groups[id] = groups[id] || null; }
    if (bad.length) return { conflicts: [...new Set(bad)], current: cur };
    for (const [k, e] of Object.entries(sets)) book[k] = e.now;
    for (const k of Object.keys(dels)) delete book[k];
    for (const [id, e] of Object.entries(gsets)) groups[id] = e.now;
    for (const id of Object.keys(gdels)) delete groups[id];
    const P = { book, groups, gidx: {} };
    fixGroups(P);
    return { doc: { book: P.book, groups: P.groups, updated: Date.now() } };
  }
  return { handle, applyPricePatch };
};
