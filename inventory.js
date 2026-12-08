"use strict";
/*
 * Inventory: stations (kitchen, bar...), the physical locations inside them, stock per ingredient and location,
 * minimum levels per station, barcodes, "I made this recipe" deductions and low-stock reports.
 * All of it lives in one document, "_inventory" (barcode service settings in "_barcode"), and is reached only
 * through /api/v1/inventory, which the app's own UI uses as well.
 *
 *   stations   {sid: {n}}
 *   locations  {lid: {n, sid, note}}
 *   items      {ingredientKey: {unit, mins: {sid: minimum}}}        tracked ingredients
 *   stock      {ingredientKey: {lid: quantity}}                     quantity in the item's unit
 *   codes      {barcode: {item, label, internal}}
 *   log        newest first, capped; "make" entries carry the changes so they can be undone
 */
const crypto = require("crypto");
const barcode = require("./barcode");

const LOG_MAX = 300;
const hex = (n) => crypto.randomBytes(n).toString("hex");
const SEED_STATION = "s_kitchen";

const COST = require("./public/cost-calc.js");
module.exports = function registerInventory(c) {
  const { route, fail, readJson, need, key, num, r4, str, idParam, has, isNumeric, getDoc, putDoc, loadPrices, loadVendors, fixGroups, eff,
    allRecipes, page, cmp, U, writeIngredient, savePrices, saveVendors } = c;

  /* ---------- storage, serialised so two scans at the same moment can't overwrite each other ---------- */
  let chain = Promise.resolve();
  const locked = (fn) => { const r = chain.then(fn); chain = r.catch(() => {}); return r; };
  const blank = () => ({ stations: {}, locations: {}, items: {}, stock: {}, codes: {}, log: [] });
  async function load() {
    const d = { ...blank(), ...((await getDoc("_inventory")) || {}) };
    if (!Object.keys(d.stations).length) d.stations[SEED_STATION] = { n: "Kitchen" };
    return d;
  }
  const save = (d) => putDoc("_inventory", { ...d, updated: Date.now() });
  const withLock = (fn) => locked(async () => { const d = await load(); const out = await fn(d); return out; });

  const qtyNum = (v, what) => {
    if (!isNumeric(v) || Math.abs(num(v)) > 1e9) throw fail(400, `${what} must be a number.`);
    return r4(num(v));
  };
  const minNum = (v, what) => { const n = qtyNum(v, what); if (n < 0) throw fail(400, `${what} can't be negative.`); return n; };
  const stationOf = (d, lid) => (d.locations[lid] || {}).sid;
  const stationRef = (d, raw, what = "station") => {
    const id = idParam(String(raw == null ? "" : raw));
    if (!d.stations[id]) throw fail(404, `Unknown ${what}.`);
    return id;
  };
  const locRef = (d, raw) => {
    const id = idParam(String(raw == null ? "" : raw));
    if (!d.locations[id]) throw fail(404, "Unknown location.");
    return id;
  };
  const sameClass = (u1, u2) => U[u1] && U[u2] && U[u1][0] === U[u2][0];
  const convert = (q, from, to) => (from === to ? q : sameClass(from, to) ? (q * U[from][1]) / U[to][1] : null);

  /* ---------- levels ---------- */
  const total = (d, k, sid) => {
    let t = 0;
    for (const [lid, q] of Object.entries(d.stock[k] || {})) if (!sid || stationOf(d, lid) === sid) t += q;
    return r4(t);
  };
  const minOf = (d, k, sid) => num(((d.items[k] || {}).mins || {})[sid]);
  /* stations where an item is below its minimum */
  const lowIn = (d, k) => Object.keys(d.stations).filter((sid) => minOf(d, k, sid) > 0 && total(d, k, sid) < minOf(d, k, sid));

  function itemOut(d, P, k, me, sid) {
    const b = P.book[k] || null, it = d.items[k] || { unit: "each", mins: {} };
    const mins = {}; for (const s of Object.keys(d.stations)) if (num(it.mins[s]) > 0) mins[s] = it.mins[s];
    const low = lowIn(d, k), stock = [];
    for (const [lid, q] of Object.entries(d.stock[k] || {})) {
      const l = d.locations[lid]; if (!l) continue;
      stock.push({ location: lid, locationName: l.n, station: l.sid, stationName: (d.stations[l.sid] || {}).n || "", quantity: q });
    }
    stock.sort((x, y) => cmp(x.stationName, y.stationName) || cmp(x.locationName, y.locationName));
    const o = {
      id: k, name: b ? b.n : k, inPriceList: !!b, category: b ? b.cat || "" : "", unit: it.unit,
      quantity: total(d, k, sid || null), minimum: sid ? minOf(d, k, sid) : null, minimums: mins,
      low: sid ? low.includes(sid) : low.length > 0, lowStations: low, stock,
      barcodes: Object.entries(d.codes).filter(([, v]) => v.item === k).map(([code, v]) => ({ code, label: v.label || "", internal: !!v.internal })),
    };
    if (me.role !== "cook") o.vendor = b ? b.vendor || "" : "";
    return o;
  }
  function summary(d) {
    const low = Object.keys(d.items).filter((k) => lowIn(d, k).length);
    return { lowCount: low.length, tracked: Object.keys(d.items).length };
  }

  /* ---------- log ---------- */
  const logAdd = (d, me, type, extra) => {
    const e = { id: "e_" + hex(5), ts: Date.now(), user: me.username, type, ...extra };
    d.log.unshift(e); if (d.log.length > LOG_MAX) d.log.length = LOG_MAX;
    return e;
  };

  /* ---------- stock changes ---------- */
  function ensureItem(d, P, k, unit) {
    if (!P.book[k]) throw fail(404, `"${k}" is not in the price list. Add it there first, or create it from the barcode form.`);
    if (!d.items[k]) {
      const pu = P.book[k].pu;
      d.items[k] = { unit: unit && U[unit] ? unit : U[pu] ? pu : "each", mins: {} };
    }
    if (!d.stock[k]) d.stock[k] = {};
    return d.items[k];
  }
  /* one change; returns the applied delta so it can be logged and undone */
  function applyChange(d, P, ch, i) {
    if (!ch || typeof ch !== "object") throw fail(400, `changes[${i}] must be an object.`);
    const k = key(ch.item);
    if (!k) throw fail(400, `changes[${i}].item is required.`);
    const lid = locRef(d, ch.location);
    const hasDelta = has(ch, "delta"), hasSet = has(ch, "set");
    if (hasDelta === hasSet) throw fail(400, `changes[${i}] needs exactly one of delta or set.`);
    ensureItem(d, P, k, ch.unit);
    const before = d.stock[k][lid] || 0;
    let after = hasSet ? minNum(ch.set, `changes[${i}].set`) : r4(before + qtyNum(ch.delta, `changes[${i}].delta`));
    if (after < 0) after = 0;
    if (after === 0 && !d.stock[k][lid] && !hasSet) { /* stays 0 */ }
    d.stock[k][lid] = after;
    return { item: k, location: lid, delta: r4(after - before), before, after };
  }
  function dropEmpty(d) {
    for (const k of Object.keys(d.stock)) if (!d.items[k]) delete d.stock[k];
  }

  /* ---------- stations ---------- */
  const mgr = (me, what) => { if (!["admin", "manager"].includes(me.role)) throw fail(403, `Your role (${me.role}) can't ${what}.`); };
  const stationOut = (d, id) => ({
    id, name: d.stations[id].n,
    locations: Object.values(d.locations).filter((l) => l.sid === id).length,
    items: Object.keys(d.items).filter((k) => Object.keys(d.stock[k] || {}).some((l) => stationOf(d, l) === id) || minOf(d, k, id) > 0).length,
  });
  route("GET", "/inventory/stations", async ({ me }) => {
    need("read", "inventory", me, "see the inventory");
    const d = await load();
    return { status: 200, body: { data: Object.keys(d.stations).sort((x, y) => cmp(d.stations[x].n, d.stations[y].n)).map((id) => stationOut(d, id)) } };
  });
  const nameUnique = (map, name, exceptId, what) => {
    if (Object.entries(map).some(([id, v]) => id !== exceptId && key(v.n) === key(name))) throw fail(409, `A ${what} named "${name}" already exists.`);
  };
  route("POST", "/inventory/stations", async ({ me, req }) => {
    need("write", "inventory", me, "add stations"); mgr(me, "add stations");
    const body = await readJson(req), n = str(body.name, "name", 60, true);
    return withLock(async (d) => {
      nameUnique(d.stations, n, null, "station");
      const id = "s_" + hex(3); d.stations[id] = { n };
      await save(d);
      return { status: 201, body: stationOut(d, id) };
    });
  });
  route("PATCH", "/inventory/stations/{id}", async ({ me, req, params }) => {
    need("write", "inventory", me, "change stations"); mgr(me, "change stations");
    const body = await readJson(req);
    return withLock(async (d) => {
      const id = stationRef(d, params[0]);
      const n = str(body.name, "name", 60, true); nameUnique(d.stations, n, id, "station");
      d.stations[id].n = n; await save(d);
      return { status: 200, body: stationOut(d, id) };
    });
  });
  route("DELETE", "/inventory/stations/{id}", async ({ me, params }) => {
    need("remove", "inventory", me, "delete stations");
    return withLock(async (d) => {
      const id = stationRef(d, params[0]);
      if (Object.keys(d.stations).length < 2) throw fail(409, "You need at least one station.");
      if (Object.values(d.locations).some((l) => l.sid === id)) throw fail(409, "This station still has locations. Move or delete them first.");
      delete d.stations[id];
      for (const it of Object.values(d.items)) delete it.mins[id];
      await save(d);
      return { status: 204 };
    });
  });

  /* ---------- locations ---------- */
  const locOut = (d, id) => {
    const l = d.locations[id];
    return { id, name: l.n, station: l.sid, stationName: (d.stations[l.sid] || {}).n || "", note: l.note || "", items: Object.keys(d.stock).filter((k) => (d.stock[k][id] || 0) > 0).length };
  };
  route("GET", "/inventory/locations", async ({ me, q }) => {
    need("read", "inventory", me, "see the inventory");
    const d = await load(), st = q.get("station");
    const ids = Object.keys(d.locations).filter((id) => !st || d.locations[id].sid === st)
      .sort((x, y) => cmp((d.stations[d.locations[x].sid] || {}).n, (d.stations[d.locations[y].sid] || {}).n) || cmp(d.locations[x].n, d.locations[y].n));
    return { status: 200, body: { data: ids.map((id) => locOut(d, id)) } };
  });
  route("POST", "/inventory/locations", async ({ me, req }) => {
    need("write", "inventory", me, "add locations"); mgr(me, "add locations");
    const body = await readJson(req), n = str(body.name, "name", 60, true), note = str(body.note, "note", 200);
    return withLock(async (d) => {
      const sid = stationRef(d, body.station);
      if (Object.values(d.locations).some((l) => l.sid === sid && key(l.n) === key(n))) throw fail(409, `This station already has a location named "${n}".`);
      const id = "l_" + hex(3); d.locations[id] = { n, sid, note };
      await save(d);
      return { status: 201, body: locOut(d, id) };
    });
  });
  route("PATCH", "/inventory/locations/{id}", async ({ me, req, params }) => {
    need("write", "inventory", me, "change locations"); mgr(me, "change locations");
    const body = await readJson(req);
    return withLock(async (d) => {
      const id = locRef(d, params[0]), l = d.locations[id];
      const n = has(body, "name") ? str(body.name, "name", 60, true) : l.n;
      const sid = has(body, "station") ? stationRef(d, body.station) : l.sid;
      if (Object.entries(d.locations).some(([o, v]) => o !== id && v.sid === sid && key(v.n) === key(n))) throw fail(409, `That station already has a location named "${n}".`);
      l.n = n; l.sid = sid; if (has(body, "note")) l.note = str(body.note, "note", 200);
      await save(d);
      return { status: 200, body: locOut(d, id) };
    });
  });
  route("DELETE", "/inventory/locations/{id}", async ({ me, req, params, q }) => {
    need("remove", "inventory", me, "delete locations");
    return withLock(async (d) => {
      const id = locRef(d, params[0]);
      const filled = Object.keys(d.stock).filter((k) => (d.stock[k][id] || 0) > 0);
      if (filled.length && q.get("force") !== "true") throw fail(409, `This location still holds ${filled.length} ingredient(s). Move the stock first, or delete with force=true.`);
      for (const k of Object.keys(d.stock)) delete d.stock[k][id];
      delete d.locations[id];
      await save(d);
      return { status: 204 };
    });
  });

  /* ---------- the stock list ---------- */
  route("GET", "/inventory", async ({ me, q }) => {
    need("read", "inventory", me, "see the inventory");
    const d = await load(), P = await loadPrices(); fixGroups(P);
    const sid = q.get("station") || "", lid = q.get("location") || "", cat = q.get("category"), ven = q.get("vendor"), s = key(q.get("q")), low = q.get("low") === "true";
    if (sid && !d.stations[sid]) throw fail(404, "Unknown station.");
    if (lid && !d.locations[lid]) throw fail(404, "Unknown location.");
    let keys = Object.keys(d.items).filter((k) => {
      const b = P.book[k];
      if (s && !(key(b ? b.n : k).includes(s) || Object.entries(d.codes).some(([code, v]) => v.item === k && code.includes(s)))) return false;
      if (cat != null && cat !== "" && key(b ? b.cat : "") !== key(cat)) return false;
      if (ven != null && ven !== "") { if (me.role === "cook") return false; if (ven === "-" ? key(b && b.vendor) : key(b ? b.vendor : "") !== key(ven)) return false; }
      if (lid && !has(d.stock[k] || {}, lid)) return false;
      if (sid && !(Object.keys(d.stock[k] || {}).some((l) => stationOf(d, l) === sid) || minOf(d, k, sid) > 0)) return false;
      if (low && !(sid ? lowIn(d, k).includes(sid) : lowIn(d, k).length)) return false;
      return true;
    });
    keys.sort((x, y) => cmp(P.book[x] ? P.book[x].n : x, P.book[y] ? P.book[y].n : y));
    const pg = page(q, keys);
    return { status: 200, body: { ...pg, data: pg.data.map((k) => { const o = itemOut(d, P, k, me, sid || null); if (lid) { o.quantity = (d.stock[k] || {})[lid] || 0; } return o; }), summary: summary(d) } };
  });
  route("GET", "/inventory/summary", async ({ me }) => {
    need("read", "inventory", me, "see the inventory");
    return { status: 200, body: summary(await load()) };
  });
  route("GET", "/inventory/items/{id}", async ({ me, params }) => {
    need("read", "inventory", me, "see the inventory");
    const d = await load(), P = await loadPrices(), k = key(idParam(params[0]));
    if (!d.items[k]) throw fail(404, "That ingredient isn't tracked in the inventory.");
    return { status: 200, body: itemOut(d, P, k, me, null) };
  });

  /* add, move, count, plus / minus: a list of changes, applied together */
  route("POST", "/inventory/adjust", async ({ me, req }) => {
    need("write", "inventory", me, "change stock");
    const body = await readJson(req);
    if (!Array.isArray(body.changes) || !body.changes.length) throw fail(400, "changes must be a list with at least one entry.");
    if (body.changes.length > 500) throw fail(400, "At most 500 changes at a time.");
    return withLock(async (d) => {
      const P = await loadPrices(); fixGroups(P);
      const done = body.changes.map((ch, i) => applyChange(d, P, ch, i));
      logAdd(d, me, "adjust", { note: str(body.note, "note", 200), changes: done.filter((x) => x.delta !== 0).slice(0, 50) });
      await save(d);
      return { status: 200, body: { data: [...new Set(done.map((x) => x.item))].map((k) => itemOut(d, P, k, me, null)), summary: summary(d) } };
    });
  });

  /* unit and minimums, one ingredient or many */
  const setItem = (d, P, k, body, me) => {
    const it = ensureItem(d, P, k, null);
    if (has(body, "unit")) {
      const u = String(body.unit || "").trim().toLowerCase();
      if (!U[u]) throw fail(400, `unit must be one of: ${Object.keys(U).join(", ")}.`);
      if (u !== it.unit) {
        if (!sameClass(u, it.unit)) {
          if (Object.values(d.stock[k] || {}).some((x) => x > 0) || Object.values(it.mins).some((x) => num(x) > 0)) throw fail(409, `Stock of ${P.book[k].n} is counted in ${it.unit}; ${u} is a different kind of unit. Set the stock to zero first.`);
        } else {
          for (const l of Object.keys(d.stock[k] || {})) d.stock[k][l] = r4(convert(d.stock[k][l], it.unit, u));
          for (const s of Object.keys(it.mins)) it.mins[s] = r4(convert(num(it.mins[s]), it.unit, u));
        }
        it.unit = u;
      }
    }
    if (has(body, "minimum")) {
      const sid = stationRef(d, body.station);
      const n = minNum(body.minimum, "minimum");
      if (n > 0) it.mins[sid] = n; else delete it.mins[sid];
    }
  };
  route("PATCH", "/inventory/items/{id}", async ({ me, req, params }) => {
    need("write", "inventory", me, "change minimums"); mgr(me, "change minimums");
    const body = await readJson(req);
    return withLock(async (d) => {
      const P = await loadPrices(); fixGroups(P); const k = key(idParam(params[0]));
      if (!d.items[k]) throw fail(404, "That ingredient isn't tracked in the inventory.");
      setItem(d, P, k, body, me); await save(d);
      return { status: 200, body: itemOut(d, P, k, me, null) };
    });
  });
  route("POST", "/inventory/items/bulk", async ({ me, req }) => {
    need("write", "inventory", me, "change minimums"); mgr(me, "change minimums");
    const body = await readJson(req);
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500) throw fail(400, "items must be a list of 1 to 500 ingredients.");
    return withLock(async (d) => {
      const P = await loadPrices(); fixGroups(P);
      const ks = body.items.map((x) => key(x));
      for (const k of ks) { if (!d.items[k]) throw fail(404, `"${k}" isn't tracked in the inventory.`); }
      for (const k of ks) setItem(d, P, k, body, me);
      await save(d);
      return { status: 200, body: { data: ks.map((k) => itemOut(d, P, k, me, null)), summary: summary(d) } };
    });
  });
  route("DELETE", "/inventory/items/{id}", async ({ me, params }) => {
    need("remove", "inventory", me, "stop tracking ingredients");
    return withLock(async (d) => {
      const k = key(idParam(params[0]));
      if (!d.items[k]) throw fail(404, "That ingredient isn't tracked in the inventory.");
      delete d.items[k]; delete d.stock[k];
      for (const code of Object.keys(d.codes)) if (d.codes[code].item === k) delete d.codes[code];
      await save(d);
      return { status: 204 };
    });
  });
  /* the UI calls this after renaming an ingredient so stock and barcodes follow it */
  route("POST", "/inventory/rename", async ({ me, req }) => {
    need("write", "inventory", me, "rename"); mgr(me, "rename ingredients");
    const body = await readJson(req), from = key(body.from), to = key(body.to);
    if (!from || !to) throw fail(400, "from and to are required.");
    return withLock(async (d) => {
      let moved = 0;
      if (from !== to && d.items[from] && !d.items[to]) {
        d.items[to] = d.items[from]; d.stock[to] = d.stock[from] || {}; delete d.items[from]; delete d.stock[from]; moved = 1;
        for (const v of Object.values(d.codes)) if (v.item === from) v.item = to;
        await save(d);
      }
      return { status: 200, body: { moved } };
    });
  });

  /* ---------- barcodes ---------- */
  const CODE_RE = /^[A-Za-z0-9._-]{3,40}$/;
  const ean13 = (body12) => {
    let s = 0; for (let i = 0; i < 12; i++) s += Number(body12[i]) * (i % 2 ? 3 : 1);
    return body12 + String((10 - (s % 10)) % 10);
  };
  /* in-store codes start with 2, the range reserved for them, so they never clash with product codes */
  const makeCode = (d) => {
    for (let i = 0; i < 50; i++) {
      const body = "2" + String(crypto.randomInt(0, 1e11)).padStart(11, "0"), code = ean13(body);
      if (!d.codes[code]) return code;
    }
    throw fail(500, "Couldn't make a free barcode. Try again.");
  };
  /* a scanner may drop or add the leading zero of a UPC-A / EAN-13 */
  const variants = (code) => {
    const v = [code];
    if (/^\d+$/.test(code)) { const core = code.replace(/^0+/, ""); for (const n of [8, 12, 13, 14]) if (core.length && core.length <= n) { const x = core.padStart(n, "0"); if (!v.includes(x)) v.push(x); } }
    return v;
  };
  const findCode = (d, code) => { for (const v of variants(code)) if (d.codes[v]) return v; return null; };
  const cleanCode = (raw) => {
    const code = String(raw == null ? "" : raw).trim();
    if (!CODE_RE.test(code)) throw fail(400, "A barcode is 3 to 40 letters, digits, dots, dashes or underscores.");
    return code;
  };
  const codeOut = (d, P, code) => { const v = d.codes[code]; return { code, item: v.item, name: P.book[v.item] ? P.book[v.item].n : v.item, label: v.label || "", internal: !!v.internal }; };

  route("GET", "/inventory/barcodes", async ({ me, q }) => {
    need("read", "inventory", me, "see barcodes");
    const d = await load(), P = await loadPrices(), item = key(q.get("item"));
    const codes = Object.keys(d.codes).filter((c2) => !item || d.codes[c2].item === item).sort();
    const pg = page(q, codes);
    return { status: 200, body: { ...pg, data: pg.data.map((c2) => codeOut(d, P, c2)) } };
  });
  /* link a code to an ingredient; code omitted (or generate=true) makes a new in-store code.
     "create" makes the ingredient too, with the price details a recipe needs. */
  route("POST", "/inventory/barcodes", async ({ me, req }) => {
    need("write", "inventory", me, "add barcodes");
    const body = await readJson(req);
    return withLock(async (d) => {
      const P = await loadPrices(), V = await loadVendors(); fixGroups(P);
      let k = key(body.item), createdItem = null;
      if (body.create) {
        need("write", "prices", me, "create ingredients");
        if (typeof body.create !== "object") throw fail(400, "create must be an object.");
        k = writeIngredient(P, V, null, body.create, false);
        await savePrices(P); await saveVendors(V); createdItem = P.book[k].n;
      }
      if (!k) throw fail(400, "item (or create) is required.");
      if (!P.book[k]) throw fail(404, "That ingredient isn't in the price list.");
      const gen = body.generate === true || body.code == null || body.code === "";
      const code = gen ? makeCode(d) : cleanCode(body.code);
      const known = findCode(d, code);
      if (known && d.codes[known].item !== k) throw fail(409, `That barcode already belongs to ${(P.book[d.codes[known].item] || { n: d.codes[known].item }).n}.`);
      if (!known) d.codes[code] = { item: k, label: str(body.label, "label", 80), internal: gen || undefined };
      ensureItem(d, P, k, body.unit);
      await save(d);
      return { status: known ? 200 : 201, body: { ...codeOut(d, P, known || code), createdIngredient: createdItem } };
    });
  });
  route("DELETE", "/inventory/barcodes/{code}", async ({ me, params }) => {
    need("remove", "inventory", me, "delete barcodes");
    return withLock(async (d) => {
      const code = idParam(params[0]);
      if (!d.codes[code]) throw fail(404, "Unknown barcode.");
      delete d.codes[code]; await save(d);
      return { status: 204 };
    });
  });

  /* ---------- barcode services ---------- */
  const ENV_KEYS = { upcitemdb: "UPCITEMDB_KEY", goupc: "GOUPC_KEY", barcodelookup: "BARCODELOOKUP_KEY" };
  const providerList = async () => {
    const saved = (await getDoc("_barcode")) || {};
    return barcode.normalize(saved.providers).map((p) => {
      const ev = ENV_KEYS[p.id] && process.env[ENV_KEYS[p.id]];
      return ev && !p.key ? { ...p, key: ev, enabled: p.enabled || p.id !== "upcitemdb" } : p;
    });
  };
  route("GET", "/inventory/providers", async ({ me }) => {
    need("read", "inventory", me, "see barcode services");
    const list = barcode.publicConfig(await providerList());
    if (me.role !== "admin") return { status: 200, body: { data: list.filter((p) => p.enabled).map((p) => ({ id: p.id, name: p.name })), editable: false } };
    return { status: 200, body: { data: list, editable: true } };
  });
  route("PUT", "/inventory/providers", async ({ me, req }) => {
    if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't change barcode services.`);
    const body = await readJson(req);
    return locked(async () => {
      const saved = (await getDoc("_barcode")) || {};
      const merged = barcode.mergeConfig(saved.providers, body, fail);
      await putDoc("_barcode", { providers: merged, updated: Date.now() });
      barcode.clearCache();
      return { status: 200, body: { data: barcode.publicConfig(await providerList()), editable: true } };
    });
  });
  route("POST", "/inventory/providers/{id}/test", async ({ me, req, params }) => {
    if (me.role !== "admin") throw fail(403, `Your role (${me.role}) can't test barcode services.`);
    const id = String(idParam(params[0])), body = (await readJson(req)) || {};
    const saved = (await getDoc("_barcode")) || {};
    const merged = barcode.mergeConfig(saved.providers, { providers: [{ ...body, id, enabled: true }] }, fail).find((p) => p.id === id);
    if (!merged) throw fail(404, "Unknown service.");
    if ((barcode.PROVIDERS.find((x) => x.id === id) || {}).needsKey && !merged.key) return { status: 200, body: { ok: false, ms: 0, error: "This service needs an API key." } };
    return { status: 200, body: await barcode.testProvider(merged, "3017620422003") };
  });
  route("GET", "/inventory/lookup/{code}", async ({ me, params }) => {
    need("write", "inventory", me, "look up barcodes");
    const code = cleanCode(idParam(params[0]));
    const d = await load(), P = await loadPrices(), known = findCode(d, code);
    if (known) return { status: 200, body: { code, known: true, ...codeOut(d, P, known) } };
    const r = await barcode.lookup(code, await providerList());
    return { status: 200, body: { code, known: false, found: r.found, source: r.source, product: r.product, tried: r.tried } };
  });

  /* scan: a known code changes stock; an unknown one is looked up so the UI can link or create it */
  route("POST", "/inventory/scan", async ({ me, req }) => {
    need("write", "inventory", me, "scan");
    const body = await readJson(req), code = cleanCode(body.code);
    const mode = body.mode == null ? "add" : body.mode;
    if (!["add", "remove", "set"].includes(mode)) throw fail(400, "mode must be add, remove or set.");
    const amount = body.quantity == null ? (mode === "set" ? null : 1) : minNum(body.quantity, "quantity");
    if (mode === "set" && amount == null) throw fail(400, "quantity is required with mode set.");
    const pre = await load(), known0 = findCode(pre, code);
    if (!known0) {
      const r = await barcode.lookup(code, await providerList());
      return { status: 200, body: { code, known: false, found: r.found, source: r.source, product: r.product, tried: r.tried } };
    }
    return withLock(async (d) => {
      const P = await loadPrices(); fixGroups(P);
      const known = findCode(d, code); if (!known) throw fail(409, "That barcode was just removed.");
      const k = d.codes[known].item, lid = locRef(d, body.location);
      const ch = applyChange(d, P, mode === "set" ? { item: k, location: lid, set: amount } : { item: k, location: lid, delta: mode === "remove" ? -amount : amount }, 0);
      logAdd(d, me, "scan", { code: known, changes: [ch] });
      await save(d);
      return { status: 200, body: { code: known, known: true, change: ch, item: itemOut(d, P, k, me, null), summary: summary(d) } };
    });
  });

  /* ---------- making a recipe ---------- */
  /* a recipe's ingredient lines with sub-recipes expanded (q servings of a sub-recipe = q/servings of its lines) and yield applied */
  async function flatLines(rec, mult, stack) {
    const out = [];
    for (const it of rec.items || []) {
      const q = num(it.q) * mult; if (!(q > 0)) continue;
      if (it.t === "r") {
        const rid = String(it.rid || ""), sub = rid && !rid.startsWith("_") && !stack.includes(rid) ? await getDoc(rid) : null;
        if (!sub || !Array.isArray(sub.items)) continue;
        out.push(...await flatLines(sub, q / (num(sub.servings) || 1), [...stack, rid]));
      } else out.push({ n: it.n, u: it.u, q: q / COST.yieldOf(it) });
    }
    return out;
  }
  function planMake(d, P, rec, factor, sid) {
    const locs = Object.keys(d.locations).filter((l) => d.locations[l].sid === sid).sort((x, y) => cmp(d.locations[x].n, d.locations[y].n));
    const lines = new Map();
    for (const it of rec.items || []) {
      const b = eff(P, it.n), k = b ? key(b.n) : key(it.n);
      const u = String(it.u || "").toLowerCase(), q = num(it.q) * factor;
      const cur = lines.get(k) || { item: k, name: b ? b.n : it.n, need: 0, unit: u, parts: [] };
      cur.parts.push({ q, u }); lines.set(k, cur);
    }
    const out = [], changes = [];
    for (const l of lines.values()) {
      const tr = d.items[l.item];
      if (!tr) { out.push({ item: l.item, name: l.name, status: "untracked" }); continue; }
      let need = 0, bad = false;
      for (const p of l.parts) { const v = convert(p.q, p.u, tr.unit); if (v == null) { bad = true; break; } need += v; }
      if (bad) { out.push({ item: l.item, name: l.name, unit: tr.unit, status: "unit", note: `The recipe measures this in a different kind of unit than the stock (${tr.unit}).` }); continue; }
      need = r4(need);
      const available = total(d, l.item, sid);
      let left = need;
      for (const lid of locs) {
        const have = (d.stock[l.item] || {})[lid] || 0;
        if (have <= 0 || left <= 0) continue;
        const take = Math.min(have, left); left = r4(left - take);
        changes.push({ item: l.item, location: lid, delta: -r4(take), before: have, after: r4(have - take) });
      }
      out.push({ item: l.item, name: l.name, unit: tr.unit, need, available, after: r4(Math.max(0, available - need)), short: r4(left), status: left > 0 ? "short" : "ok" });
    }
    return { lines: out, changes };
  }
  route("POST", "/inventory/make", async ({ me, req }) => {
    need("write", "inventory", me, "update stock");
    const body = await readJson(req);
    return withLock(async (d) => {
      const P = await loadPrices(); fixGroups(P);
      const rid = String(body.recipe == null ? "" : body.recipe);
      const rec = rid && !rid.startsWith("_") ? await getDoc(rid) : null;
      if (!rec || !Array.isArray(rec.items)) throw fail(404, "Recipe not found.");
      const sid = stationRef(d, body.station);
      let factor, servings = null;
      if (has(body, "servings")) { servings = num(body.servings); if (!(servings > 0) || servings > 1e6) throw fail(400, "servings must be a number greater than 0."); factor = servings / (num(rec.servings) || 1); }
      else if (has(body, "factor")) { factor = num(body.factor); if (!(factor > 0) || factor > 1e6) throw fail(400, "factor must be a number greater than 0."); servings = r4(factor * (num(rec.servings) || 1)); }
      else throw fail(400, "Give servings (how many you are making) or factor.");
      const plan = planMake(d, P, { items: await flatLines(rec, 1, [rid]) }, factor, sid);
      const res = { recipe: rid, recipeName: rec.name, station: sid, stationName: d.stations[sid].n, servings, factor: r4(factor), lines: plan.lines };
      if (body.dryRun === true) return { status: 200, body: { ...res, dryRun: true } };
      for (const ch of plan.changes) d.stock[ch.item][ch.location] = ch.after;
      const e = logAdd(d, me, "make", { recipe: rid, recipeName: rec.name, station: sid, servings, changes: plan.changes.map((x) => ({ item: x.item, location: x.location, delta: x.delta })) });
      await save(d);
      const low = Object.keys(d.items).filter((k) => plan.lines.some((l) => l.item === k) && lowIn(d, k).includes(sid)).map((k) => ({ item: k, name: P.book[k] ? P.book[k].n : k, quantity: total(d, k, sid), minimum: minOf(d, k, sid), unit: d.items[k].unit }));
      return { status: 200, body: { ...res, logId: e.id, nowLow: low, summary: summary(d) } };
    });
  });
  route("POST", "/inventory/log/{id}/undo", async ({ me, params }) => {
    need("write", "inventory", me, "undo");
    return withLock(async (d) => {
      const e = d.log.find((x) => x.id === params[0]);
      if (!e || e.type !== "make") throw fail(404, "Nothing to undo with that id.");
      if (e.undone) throw fail(409, "That was already undone.");
      for (const ch of e.changes) { if (d.stock[ch.item] && d.locations[ch.location]) d.stock[ch.item][ch.location] = r4(((d.stock[ch.item] || {})[ch.location] || 0) - ch.delta); }
      e.undone = true; e.undoneBy = me.username;
      await save(d);
      return { status: 200, body: { undone: e.id, summary: summary(d) } };
    });
  });
  route("GET", "/inventory/log", async ({ me, q }) => {
    need("read", "inventory", me, "see the inventory");
    const d = await load();
    return { status: 200, body: page(q, d.log.map((e) => ({ id: e.id, time: e.ts, user: e.user, type: e.type, recipe: e.recipeName || null, servings: e.servings == null ? null : e.servings, station: e.station || null, note: e.note || "", undone: !!e.undone, changes: (e.changes || []).length }))) };
  });

  /* ---------- low stock and what to order, per station and vendor ---------- */
  route("GET", "/inventory/low", async ({ me, q }) => {
    need("read", "inventory", me, "see the inventory");
    const d = await load(), P = await loadPrices(), sf = q.get("station"); fixGroups(P);
    const rows = [];
    for (const k of Object.keys(d.items)) for (const sid of lowIn(d, k)) {
      if (sf && sid !== sf) continue;
      const have = total(d, k, sid), min = minOf(d, k, sid);
      const row = { item: k, name: P.book[k] ? P.book[k].n : k, station: sid, stationName: d.stations[sid].n, unit: d.items[k].unit, quantity: have, minimum: min, toOrder: r4(min - have), category: P.book[k] ? P.book[k].cat || "" : "" };
      if (me.role !== "cook") row.vendor = P.book[k] ? P.book[k].vendor || "" : "";
      rows.push(row);
    }
    rows.sort((x, y) => cmp(x.stationName, y.stationName) || cmp(x.vendor || "", y.vendor || "") || cmp(x.name, y.name));
    const groups = [];
    for (const r of rows) {
      let g = groups.find((x) => x.station === r.station && x.vendor === (r.vendor || ""));
      if (!g) groups.push(g = { station: r.station, stationName: r.stationName, vendor: r.vendor || "", items: [] });
      g.items.push(r);
    }
    return { status: 200, body: { count: rows.length, data: rows, groups } };
  });

};
