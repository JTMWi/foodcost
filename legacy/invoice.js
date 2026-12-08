"use strict";
/*
 * Invoice and delivery-note import: read a supplier document, match its lines to the price list, let a person check them,
 * then update the prices and show what that does to every recipe and menu item (cost per serving, cost per menu item, margin).
 *
 *   GET  /invoices/readers           which readers can be chosen right now
 *   GET  /invoices/settings          reader settings (admin edits)         PUT /invoices/settings
 *   POST /invoices/ocr/install       install Tesseract now (admin)         POST /invoices/ocr/remove
 *   POST /invoices/preview?reader=&filename=&vendor=      raw file body; nothing in the price list changes
 *   POST /invoices/apply             { id, vendor, lines:[...], dryRun? }  writes the prices (one change-log batch, source "invoice") and returns the impact
 *   GET  /invoices   GET /invoices/{id}   GET /invoices/{id}/file
 * Managers and admins only. Costing uses recipeTotals / menuCost from api.js, so there is no second copy of the formulas.
 */
const crypto = require("crypto"), path = require("path");
const R = require("./invoice-read");
const { match, newName } = require("./importer");

const MAX_FILE = 12 * 1024 * 1024, STAGE_MS = 24 * 3600 * 1000;
const clean = (s, max = 200) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);

module.exports = function (c) {
  const COST = require("./public/cost-calc.js");
  const { route, fail, a, need, readJson, readRaw, key, num, r4, getDoc, loadPrices, loadMenu, allRecipes, fixGroups, recipeTotals, menuCost, ppu, eff, hist, U, SEC, dataDir } = c;
  const mgr = (me, what) => { if (!["admin", "manager"].includes(me.role)) throw fail(403, `Your role (${me.role}) can't ${what}.`); need("write", "prices", me, what); };
  const hex = (n) => crypto.randomBytes(n).toString("hex");
  const { seal, unseal } = require("./secret")(dataDir || "/data", fail);
  const getSet = async (k) => { const r = await a.get("SELECT v FROM settings WHERE k = ?", [k]); return r ? r.v : null; };
  const setSet = (k, v) => a.run("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", [k, String(v)]);
  let chain = Promise.resolve();
  const locked = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  /* ---------- readers and their settings ---------- */
  const ocr = R.ocrManager({ dir: path.join(dataDir || "/data", "ocr"), log: (m) => console.log("[invoice] " + m) });
  const ocrOn = async () => process.env.FOODCOST_OCR === "tesseract" || (await getSet("invoice_ocr")) === "on";
  setTimeout(async () => { try { if ((await ocrOn()) && !ocr.status().installed) ocr.install(); } catch { /* database not ready: next start */ } }, 1500).unref();
  async function aiCfg() {
    let j = {}; try { j = JSON.parse((await getSet("invoice_ai")) || "{}"); } catch { /* none */ }
    return { provider: j.provider || "", model: j.model || "", key: j.key ? unseal(j.key) : "", hint: j.hint || "" };
  }
  async function readers() {
    const o = ocr.status(), ai = await aiCfg(), on = await ocrOn();
    return [
      { id: "builtin", name: "Built-in reader", available: true, note: "CSV, Excel and PDFs that contain text. Nothing leaves this server." },
      { id: "tesseract", name: "Tesseract (OCR)", available: o.installed, enabled: on, installing: o.installing, error: o.error, note: o.installed ? "Photos and scanned PDFs, read on this server." : on ? (o.installing ? "Installing…" : "Not installed yet.") : "Switched off. An admin can switch it on in the reader settings." },
      { id: "ai", name: "AI reader", available: !!(ai.provider && ai.key), provider: ai.provider, note: ai.key ? `Photos and PDFs, read by ${R.AI[ai.provider] ? R.AI[ai.provider].name : ai.provider}. The invoice is sent to them.` : "Needs an API key from an admin (reader settings)." },
    ];
  }
  route("GET", "/invoices/readers", async ({ me }) => { mgr(me, "import invoices"); return { status: 200, body: { data: await readers() } }; });
  route("GET", "/invoices/settings", async ({ me }) => {
    mgr(me, "see invoice settings");
    const ai = await aiCfg(), o = ocr.status(), on = await ocrOn();
    return { status: 200, body: { editable: me.role === "admin", readers: await readers(), ocr: { enabled: on, fromEnvironment: process.env.FOODCOST_OCR === "tesseract", ...o }, ai: { provider: ai.provider, model: ai.model, keySet: !!ai.key, keyHint: ai.hint, providers: Object.entries(R.AI).map(([id, p]) => ({ id, name: p.name, defaultModel: p.model, pdf: p.pdf })) } } };
  });
  route("PUT", "/invoices/settings", async ({ me, req }) => {
    if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't change invoice settings.`);
    const b = await readJson(req);
    if (b.ocr !== undefined) {
      if (typeof b.ocr !== "boolean") throw fail(400, "ocr must be true or false.");
      await setSet("invoice_ocr", b.ocr ? "on" : "off");
      if (b.ocr) ocr.install(); else if (process.env.FOODCOST_OCR !== "tesseract") ocr.remove();
    }
    if (b.ai !== undefined) {
      if (!b.ai || typeof b.ai !== "object") throw fail(400, "ai must be an object.");
      const cur = await aiCfg();
      if (b.ai.clear === true) await setSet("invoice_ai", "{}");
      else {
        const provider = b.ai.provider === undefined ? cur.provider : String(b.ai.provider || "");
        if (provider && !R.AI[provider]) throw fail(400, "provider must be one of: " + Object.keys(R.AI).join(", ") + ".");
        let k = cur.key, hint = cur.hint;
        if (b.ai.key !== undefined && !String(b.ai.key).startsWith("••••")) { k = String(b.ai.key || "").trim(); if (/\s/.test(k) || k.length > 400) throw fail(400, "That doesn't look like an API key."); hint = k ? "••••" + k.slice(-4) : ""; }
        const model = b.ai.model === undefined ? cur.model : clean(b.ai.model, 80);
        await setSet("invoice_ai", JSON.stringify({ provider, model, key: k ? seal(k) : "", hint }));
      }
    }
    const said = [];
    if (b.ocr !== undefined) said.push(`Tesseract ${b.ocr ? "switched on" : "switched off"}`);
    if (b.ai && b.ai.clear === true) said.push("AI reader key removed");
    else if (b.ai && typeof b.ai === "object") { const k = b.ai.key !== undefined && !String(b.ai.key).startsWith("\u2022\u2022\u2022\u2022"); said.push(`AI reader ${k ? "key saved" : "settings changed"}${b.ai.provider ? " (" + b.ai.provider + ")" : ""}`); }
    if (said.length) await hist.note("settings", "Invoice readers: " + said.join(", "));
    return { status: 200, body: { ok: true } };
  });
  route("POST", "/invoices/ocr/install", async ({ me }) => { if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't install Tesseract.`); await setSet("invoice_ocr", "on"); ocr.install(); return { status: 202, body: ocr.status() }; });
  route("POST", "/invoices/ocr/remove", async ({ me }) => { if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't remove Tesseract.`); await setSet("invoice_ocr", "off"); ocr.remove(); return { status: 200, body: ocr.status() }; });

  /* ---------- matching ---------- */
  const SIZE = /\b\d+(?:[.,]\d+)?\s*(?:x\s*\d+(?:[.,]\d+)?\s*)?(?:kg|gr?|l|ml|cl|dl|oz|lbs?|pcs?|st|stuks?)\b/gi;
  const cleanDesc = (d) => clean(String(d).replace(SIZE, " ").replace(/\([^)]*\)/g, " ").replace(/\b\d+\b/g, " ").replace(/[,;:/*]+/g, " "));
  const unitPrice = (b) => { const p = b && ppu(b); return p ? { value: r4(p.v), per: p.per } : null; };
  const packOut = (b) => (b ? { price: num(b.price), packSize: num(b.pq), unit: b.pu || "", unitPrice: unitPrice(b) } : null);
  async function matchLines(lines, P, vendor) {
    let mem = {}; try { mem = JSON.parse((await getSet("invoice_map")) || "{}"); } catch { /* none */ }
    const names = Object.values(P.book).map((b) => ({ name: b.n, kind: "ingredient" })), vk = key(vendor), bySku = new Map();
    for (const [k, b] of Object.entries(P.book)) if (b.sku) bySku.set(key(b.sku), k);
    return lines.map((l, i) => {
      let via = "none", k = null, cands = [], score = 0;
      if (l.sku && bySku.has(key(l.sku))) { k = bySku.get(key(l.sku)); via = "sku"; }
      if (!k) { const m = (mem[vk] || {})[key(l.description)] || (mem[""] || {})[key(l.description)]; if (m && P.book[key(m)]) { k = key(m); via = "memory"; } }
      const cd = cleanDesc(l.description) || l.description;
      if (!k) { const m = match(cd, names); cands = m.candidates.map((x) => x.name); if (m.type !== "none" && m.name) { k = key(m.name); via = "name"; score = m.score; } }
      else cands = [P.book[k].n];
      const ex = k ? P.book[k] : null, pk = R.packFor(l, ex);
      return {
        i, raw: l.raw, description: l.description, sku: l.sku || "", quantity: l.qty, quantityUnit: l.qtyUnit || "", invoiceUnitPrice: l.unitPrice, invoiceTotal: l.total,
        match: { via, ingredient: ex ? ex.n : "", score, candidates: cands },
        suggestedName: ex ? ex.n : newName(cd), create: !ex,
        old: packOut(ex), new: { price: r4(pk.price), packSize: r4(pk.pq), unit: pk.pu, from: pk.from, assumed: !!pk.assumed },
      };
    });
  }

  /* ---------- preview ---------- */
  route("POST", "/invoices/preview", async ({ me, req, q }) => {
    mgr(me, "import invoices");
    const reader = q.get("reader") || "builtin"; if (!["builtin", "tesseract", "ai"].includes(reader)) throw fail(400, "reader must be builtin, tesseract or ai.");
    let buf; try { buf = await readRaw(req, MAX_FILE); } catch (e) { throw fail(e.status || 400, e.status === 413 ? "That file is too large (12 MB at most)." : e.message); }
    if (!buf.length) throw fail(400, "Send the invoice file as the request body.");
    const filename = clean(q.get("filename") || "invoice", 120).replace(/[\\/:*?"<>|]+/g, "_");
    const vendor = clean(q.get("vendor"), 80);
    const rd = (await readers()).find((x) => x.id === reader);
    if (!rd.available) throw fail(400, reader === "tesseract" ? (rd.installing ? "Tesseract is still installing. Try again in a minute." : "Tesseract isn't switched on. An admin can switch it on in the invoice reader settings.") : "The AI reader needs an API key. An admin can add one in the invoice reader settings.");
    let out;
    try { out = await R.readInvoice({ buf, reader, ocr, ai: await aiCfg() }); }
    catch (e) { if (e.status) throw e; throw fail(reader === "ai" ? 502 : 422, String(e.message || e).slice(0, 400)); }
    const P = await loadPrices(); fixGroups(P);
    const v = vendor || out.vendor;
    const lines = await matchLines(out.lines.slice(0, 400), P, v);
    const id = "iv" + hex(8), now = Date.now();
    await a.run("DELETE FROM invoices WHERE result IS NULL AND at < ?", [now - STAGE_MS]);
    await a.run("INSERT INTO invoices (id, at, usr, vendor, filename, mime, size, reader, data, parsed, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)", [id, now, me.name || me.username || me.id, v, filename, out.mime, buf.length, out.used, buf, JSON.stringify(lines)]);
    return { status: 200, body: { id, file: { name: filename, mime: out.mime, size: buf.length }, reader: out.used, vendor: v, date: out.date, number: out.number, lines, warnings: out.warnings, duplicates: dupes(lines) } };
  });
  const dupes = (lines) => { const m = new Map(); for (const l of lines) if (l.match.ingredient) m.set(l.match.ingredient, (m.get(l.match.ingredient) || 0) + 1); return [...m].filter(([, n]) => n > 1).map(([k]) => k); };

  /* ---------- impact ---------- */
  const pct = (o, n) => (o != null && n != null && o !== 0 ? r4(((n - o) / Math.abs(o)) * 100) : null);
  const delta = (o, n) => ({ old: o == null ? null : r4(o), new: n == null ? null : r4(n), change: o == null || n == null ? null : r4(n - o), percent: pct(o, n) });
  function impactOf(P0, P1, recipes, M) {
    const changed = new Map(), ingredients = [];
    for (const [k, b] of Object.entries(P1.book)) {
      const o = P0.book[k];
      if (o && num(o.price) === num(b.price) && num(o.pq) === num(b.pq) && String(o.pu) === String(b.pu)) continue;
      changed.set(k, b.n);
      const uo = unitPrice(o), un = unitPrice(b), same = uo && un && uo.per === un.per;
      ingredients.push({ id: k, name: b.n, created: !o, old: packOut(o), new: packOut(b), unitChange: same ? delta(uo.value, un.value) : null });
    }
    const used = (names, P) => [...new Set(names.map((n) => { const b = eff(P, n); return b ? key(b.n) : null; }).filter((k) => k && changed.has(k)))].map((k) => changed.get(k));
    const rOut = [], rById = new Map();
    for (const r of recipes) {
      const x = recipeTotals(P0, r), y = recipeTotals(P1, r);
      const names = used(COST.ingredientNames(P1, r), P1);
      if (!names.length) continue;
      const o = {
        id: r.id, name: r.name || "", servings: num(r.servings) || null, ingredients: names, costPerServing: delta(x.per, y.per),
        incomplete: { old: x.bad > 0, new: y.bad > 0 },
      };
      rById.set(r.id, o);
      if (x.per !== y.per || x.bad !== y.bad) rOut.push(o);
    }
    const mOut = [];
    for (const m of Object.values(M.list)) {
      const x = menuCost(P0, m, M, recipes), y = menuCost(P1, m, M, recipes);
      const names = new Set(); for (const l of m.items || []) { if (l.t === "r") (rById.get(l.rid) || { ingredients: [] }).ingredients.forEach((n) => names.add(n)); else used([l.n], P1).forEach((n) => names.add(n)); }
      if (!names.size || (x.totalCost === y.totalCost && x.incomplete === y.incomplete)) continue;
      const net = y.netPrice, mp = (cost) => (cost != null && net ? r4(((net - cost) / net) * 100) : null), ma = (cost) => (cost != null && net ? r4(net - cost) : null);
      mOut.push({
        id: m.id, name: m.name || "", category: m.cat || "", ingredients: [...names], netPrice: net,
        cost: delta(x.totalCost, y.totalCost), margin: delta(ma(x.totalCost), ma(y.totalCost)), marginPercent: delta(mp(x.totalCost), mp(y.totalCost)),
        foodCostPercent: delta(x.foodCostPercent, y.foodCostPercent), incomplete: { old: x.incomplete, new: y.incomplete },
      });
    }
    const big = (o) => Math.abs((o.costPerServing || o.cost || {}).change || 0);
    rOut.sort((p, q) => big(q) - big(p) || p.name.localeCompare(q.name)); mOut.sort((p, q) => big(q) - big(p) || p.name.localeCompare(q.name));
    ingredients.sort((p, q) => Math.abs((q.unitChange || {}).percent || 0) - Math.abs((p.unitChange || {}).percent || 0) || p.name.localeCompare(q.name));
    return {
      summary: { ingredients: ingredients.length, newIngredients: ingredients.filter((i) => i.created).length, recipes: rOut.length, menuItems: mOut.length, recipesCostUp: rOut.filter((r) => r.costPerServing.change > 0).length, recipesCostDown: rOut.filter((r) => r.costPerServing.change < 0).length, menuItemsMarginDown: mOut.filter((m) => m.margin.change < 0).length, menuItemsMarginUp: mOut.filter((m) => m.margin.change > 0).length },
      ingredients, recipes: rOut, menuItems: mOut,
    };
  }

  /* ---------- apply ---------- */
  function checkLines(body) {
    if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 400) throw fail(400, "lines must be a list of 1 to 400 lines.");
    const out = [];
    body.lines.forEach((l, i) => {
      if (!l || typeof l !== "object") throw fail(400, `lines[${i}] must be an object.`);
      if (l.skip === true) return;
      const name = clean(l.ingredient || l.name, 120); if (!name) throw fail(400, `lines[${i}] needs an ingredient name.`);
      const price = Number(String(l.price == null ? "" : l.price).replace(",", ".")), pq = Number(String(l.packSize == null ? "" : l.packSize).replace(",", "."));
      if (!(price > 0) || price > 1e9) throw fail(400, `lines[${i}].price must be a number above 0.`);
      if (!(pq > 0) || pq > 1e9) throw fail(400, `lines[${i}].packSize must be a number above 0.`);
      const unit = String(l.unit || "").trim().toLowerCase(); if (!U[unit]) throw fail(400, `lines[${i}].unit must be one of: ${Object.keys(U).join(", ")}.`);
      out.push({ name, create: l.create === true, price, pq, unit, sku: clean(l.sku, 60), description: clean(l.description, 200) });
    });
    if (!out.length) throw fail(400, "Every line is skipped: nothing to update.");
    return out;
  }
  function applyLines(P, lines, vendor) {
    const touched = [];
    for (const l of lines) {
      let k = key(l.name), b = P.book[k];
      if (!b) {
        if (P.gidx[k]) throw fail(409, `"${l.name}" is an ingredient group name, so it can't take a price. Pick one of its ingredients.`);
        if (!l.create) throw fail(400, `"${l.name}" isn't in the price list. Mark the line as a new ingredient or pick an existing one.`);
        b = P.book[k] = { n: l.name, price: "", pq: "", pu: "kg", cat: "", vendor: "", sku: "" };
      }
      b.price = String(r4(l.price)); b.pq = String(r4(l.pq)); b.pu = l.unit;
      if (vendor) b.vendor = vendor;
      if (l.sku && !b.sku) b.sku = l.sku;
      touched.push(k);
    }
    fixGroups(P); return touched;
  }
  route("POST", "/invoices/apply", async ({ me, req }) => {
    mgr(me, "update prices from an invoice");
    const body = await readJson(req), lines = checkLines(body), vendor = clean(body.vendor, 80);
    const row = body.id ? await a.get("SELECT id, result FROM invoices WHERE id = ?", [String(body.id)]) : null;
    if (body.id && !row) throw fail(404, "That import has expired. Read the invoice again.");
    if (row && row.result && body.dryRun !== true) throw fail(409, "This invoice was already applied.");
    const recipes = await allRecipes(), M = await loadMenu();
    if (body.dryRun === true) {
      const P0 = await loadPrices(); fixGroups(P0); const P1 = JSON.parse(JSON.stringify({ book: P0.book, groups: P0.groups })); P1.gidx = {}; fixGroups(P1); applyLines(P1, lines, vendor);
      return { status: 200, body: { dryRun: true, ...impactOf(P0, P1, recipes, M) } };
    }
    hist.setSrc("invoice");
    const res = await locked(async () => {
      const P0 = await loadPrices(); fixGroups(P0);
      const P1 = JSON.parse(JSON.stringify({ book: P0.book, groups: P0.groups })); P1.gidx = {}; fixGroups(P1);
      applyLines(P1, lines, vendor);
      await c.putDoc("_prices", { book: P1.book, groups: P1.groups, updated: Date.now() });
      return impactOf(P0, P1, recipes, M);
    });
    /* remember what each description meant, for the next invoice from this supplier */
    let mem = {}; try { mem = JSON.parse((await getSet("invoice_map")) || "{}"); } catch { /* start over */ }
    const vk = key(vendor); mem[vk] = mem[vk] || {};
    for (const l of lines) if (l.description) mem[vk][key(l.description)] = l.name;
    if (Object.keys(mem[vk]).length > 2000) mem[vk] = Object.fromEntries(Object.entries(mem[vk]).slice(-2000));
    await setSet("invoice_map", JSON.stringify(mem));
    const id = row ? row.id : "iv" + hex(8);
    /* what this supplier charged per kg, litre or piece, kept for the supplier comparison */
    const prices = vendor ? lines.map((l) => { const p = COST.ppu({ price: l.price, pq: l.pq, pu: l.unit }); return p ? { k: key(l.name), name: l.name, price: r4(l.price), pq: r4(l.pq), unit: l.unit, v: r4(p.v), per: p.per } : null; }).filter(Boolean) : [];
    const record = { at: Date.now(), user: me.name || me.username || me.id, vendor, lines: lines.length, prices, ...res };
    if (row) await a.run("UPDATE invoices SET result = ?, vendor = ? WHERE id = ?", [JSON.stringify(record), vendor, id]);
    else await a.run("INSERT INTO invoices (id, at, usr, vendor, filename, mime, size, reader, data, parsed, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)", [id, Date.now(), record.user, vendor, "(no file)", "", 0, "manual", Buffer.alloc(0), JSON.stringify(record)]);
    return { status: 200, body: { invoiceId: id, appliedAt: record.at, ...res } };
  });

  /* ---------- history of imports ---------- */
  route("GET", "/invoices", async ({ me }) => {
    mgr(me, "see invoice imports");
    const rows = await a.all("SELECT id, at, usr, vendor, filename, size, reader, result FROM invoices WHERE result IS NOT NULL ORDER BY at DESC LIMIT 100");
    return { status: 200, body: { data: rows.map((r) => { const j = JSON.parse(r.result); return { id: r.id, at: Number(r.at), user: r.usr, vendor: r.vendor, filename: r.filename, size: r.size, reader: r.reader, lines: j.lines, summary: j.summary }; }) } };
  });
  /* latest price per supplier for each ingredient, from the invoices applied with a supplier name; ?all=1 also lists
     ingredients that only one supplier has priced */
  route("GET", "/invoices/suppliers", async ({ me, q }) => {
    mgr(me, "compare supplier prices");
    const rows = await a.all("SELECT id, at, vendor, result FROM invoices WHERE result IS NOT NULL ORDER BY at DESC LIMIT 1000");
    const byItem = new Map(); let invoices = 0;
    for (const r of rows) {
      let j; try { j = JSON.parse(r.result); } catch { continue; }
      if (!Array.isArray(j.prices) || !j.prices.length) continue;
      invoices++;
      for (const p of j.prices) {
        const m = byItem.get(p.k) || byItem.set(p.k, { key: p.k, name: p.name, per: p.per, sup: new Map() }).get(p.k), vk = key(r.vendor);
        if (!m.sup.has(vk) && p.per === m.per) m.sup.set(vk, { vendor: r.vendor, unitPrice: p.v, price: p.price, packSize: p.pq, unit: p.unit, at: Number(r.at), invoiceId: r.id });
      }
    }
    const P = await loadPrices(), all = q.get("all") === "1", out = [];
    for (const m of byItem.values()) {
      const s = [...m.sup.values()].sort((x, y) => x.unitPrice - y.unitPrice || x.vendor.localeCompare(y.vendor));
      if (s.length < 2 && !all) continue;
      const lo = s[0].unitPrice, hi = s[s.length - 1].unitPrice;
      s.forEach((x) => { x.cheapest = x.unitPrice === lo && s.length > 1; });
      const b = P.book[m.key];
      out.push({ ingredient: b ? b.n : m.name, per: m.per, suppliers: s, spreadPercent: s.length > 1 && lo > 0 ? r4(((hi - lo) / lo) * 100) : 0, current: b ? { vendor: b.vendor || "", unitPrice: unitPrice(b) } : null });
    }
    out.sort((x, y) => y.spreadPercent - x.spreadPercent || x.ingredient.localeCompare(y.ingredient));
    return { status: 200, body: { invoices, data: out } };
  });
  route("GET", "/invoices/{id}", async ({ me, params }) => {
    mgr(me, "see invoice imports");
    const r = await a.get("SELECT id, at, usr, vendor, filename, size, reader, result FROM invoices WHERE id = ? AND result IS NOT NULL", [params[0]]);
    if (!r) throw fail(404, "Invoice import not found.");
    return { status: 200, body: { id: r.id, filename: r.filename, reader: r.reader, ...JSON.parse(r.result) } };
  });
  route("GET", "/invoices/{id}/file", async ({ me, params, res }) => {
    mgr(me, "download invoices");
    const r = await a.get("SELECT filename, mime, data FROM invoices WHERE id = ? AND result IS NOT NULL", [params[0]]);
    if (!r || !r.data || !r.data.length) throw fail(404, "No file is kept for that import.");
    const data = Buffer.from(r.data);
    res.writeHead(200, { "Content-Type": r.mime || "application/octet-stream", "Content-Length": data.length, "Content-Disposition": `attachment; filename="${String(r.filename).replace(/[^\w. -]/g, "_")}"`, "Cache-Control": "private, no-store", ...SEC });
    res.end(data);
    return { handled: true };
  });
};
