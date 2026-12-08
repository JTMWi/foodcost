"use strict";
/* Change log and undo. Every save of a document goes through saveDoc/removeDoc here (the browser's /api/docs, the REST API, imports,
   undo itself): the stored document is compared with the new one, and one row per changed ingredient, group, vendor, menu item or recipe
   (and per changed inventory setup) is written to the `changes` table with the old and new value. Rows saved in one request share a batch.
   Undo puts the old value back through the same save path (so it is logged too), and is refused when a later change touched the same item.
   Stock counts are not logged (the inventory has its own log). Logging never blocks a save. */
const crypto = require("crypto");
const { AsyncLocalStorage } = require("async_hooks");

const IGN = new Set(["updated", "updated_at"]);
const stable = (v) => JSON.stringify(v, (k, x) => {
  if (IGN.has(k)) return undefined;
  if (x && typeof x === "object" && !Array.isArray(x)) return Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]]));
  return x;
});
const same = (x, y) => (x == null && y == null) || (x != null && y != null && stable(x) === stable(y));
const INV_PARTS = ["stations", "locations", "items", "codes"];
const fmt = (v) => { if (v === null || v === undefined || v === "") return "empty"; const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > 28 ? s.slice(0, 26) + "…" : s; };
function fieldDiff(o, n) {
  const out = [];
  for (const k of [...new Set([...Object.keys(o || {}), ...Object.keys(n || {})])]) {
    if (IGN.has(k) || k === "id" || same(o && o[k], n && n[k])) continue;
    const a = o && o[k], b = n && n[k];
    if (k === "nu") out.push("nutrition changed");
    else if (k === "al" || k === "am" || k === "dt") { if (!out.includes("allergens changed")) out.push("allergens changed"); }
    else if (Array.isArray(a) || Array.isArray(b)) out.push(k === "items" ? `ingredient lines ${(a || []).length} → ${(b || []).length}${(a || []).length === (b || []).length ? " (edited)" : ""}` : k === "steps" ? "method changed" : k === "photos" ? "photos changed" : `${k} changed`);
    else if ((a && typeof a === "object") || (b && typeof b === "object")) out.push(`${k} changed`);
    else out.push(`${k} ${fmt(a)} → ${fmt(b)}`);
  }
  return out;
}
const describe = (o, n) => { const d = fieldDiff(o, n); return d.length ? d.slice(0, 3).join("; ") + (d.length > 3 ? `; +${d.length - 3} more` : "") : "changed"; };

function createHistory({ a, fail, send, readJson, canWrite, SEC }) {
  const als = new AsyncLocalStorage();
  let ord = Date.now() * 1000, normalizers = {};
  const hex = (n) => crypto.randomBytes(n).toString("hex");

  async function init() {
    await a.exec("CREATE TABLE IF NOT EXISTS changes (id TEXT PRIMARY KEY, ord BIGINT NOT NULL, at BIGINT NOT NULL, batch TEXT NOT NULL, usr TEXT NOT NULL, src TEXT NOT NULL, doc TEXT NOT NULL, kind TEXT NOT NULL, op TEXT NOT NULL, k TEXT NOT NULL, label TEXT NOT NULL, summary TEXT NOT NULL, old TEXT, new TEXT, undone INTEGER NOT NULL DEFAULT 0, reverts TEXT)");
    await a.exec("CREATE INDEX IF NOT EXISTS changes_ord ON changes (ord)");
    await a.exec("CREATE INDEX IF NOT EXISTS changes_batch ON changes (batch)");
  }
  const enter = (user, src) => als.enterWith({ user: user || "", src, batch: hex(6) });
  const setSrc = (src) => { const s = als.getStore(); if (s) s.src = src; };
  const store = () => als.getStore() || { user: "system", src: "system", batch: hex(6) };
  const setNormalizer = (docId, fn) => { normalizers[docId] = fn; };

  /* ---- what changed between two versions of one document ---- */
  const loggable = (id) => id === "_prices" || id === "_vendors" || id === "_menu" || id === "_inventory" || !id.startsWith("_");
  function mapDiff(kind, o, n, labelOf, out) {
    o = o || {}; n = n || {};
    for (const k of new Set([...Object.keys(o), ...Object.keys(n)])) {
      const x = o[k], y = n[k];
      if (x === undefined && y !== undefined) out.push({ kind, op: "add", k, label: labelOf(y, k), old: null, new: y, summary: `Added ${kindName(kind)} “${labelOf(y, k)}”` });
      else if (x !== undefined && y === undefined) out.push({ kind, op: "delete", k, label: labelOf(x, k), old: x, new: null, summary: `Deleted ${kindName(kind)} “${labelOf(x, k)}”` });
      else if (JSON.stringify(x) !== JSON.stringify(y) && !same(x, y)) out.push({ kind, op: "edit", k, label: labelOf(y, k), old: x, new: y, summary: `${labelOf(y, k)}: ${describe(x, y)}` });
    }
  }
  const kindName = (k) => ({ ingredient: "ingredient", group: "group", vendor: "vendor", menu: "menu item", recipe: "recipe" }[k] || k);
  function diffDoc(id, o, n) {
    const out = [];
    if (id === "_prices") { mapDiff("ingredient", o && o.book, n && n.book, (v, k) => v.n || k, out); mapDiff("group", o && o.groups, n && n.groups, (v, k) => v.n || k, out); }
    else if (id === "_vendors") mapDiff("vendor", o && o.list, n && n.list, (v, k) => v.n || v.name || k, out);
    else if (id === "_menu") {
      mapDiff("menu", o && o.list, n && n.list, (v, k) => v.name || k, out);
      for (const f of ["target", "vat"]) if (o && n && String(o[f]) !== String(n[f])) out.push({ kind: "menu-settings", op: "edit", k: f, label: f === "target" ? "Menu cost target" : "Menu VAT", old: o[f], new: n[f], summary: `${f === "target" ? "Menu cost target" : "Menu VAT"}: ${fmt(o[f])} → ${fmt(n[f])}` });
    } else if (id === "_inventory") {
      o = o || {};
      const oo = {}, nn = {}, ch = [];
      for (const p of INV_PARTS) if (!same(o[p], n && n[p])) { oo[p] = o[p] === undefined ? null : o[p]; nn[p] = n && n[p] !== undefined ? n[p] : null; ch.push(p); }
      if (ch.length) out.push({ kind: "inventory", op: "edit", k: ch.join(","), label: "Inventory setup", old: oo, new: nn, summary: "Inventory setup changed: " + ch.map((p) => ({ stations: "stations", locations: "locations", items: "units and minimums", codes: "barcodes" }[p])).join(", ") });
    } else if (!id.startsWith("_")) {
      const label = (n && n.name) || (o && o.name) || id;
      if (!o && n) out.push({ kind: "recipe", op: "add", k: id, label, old: null, new: n, summary: `Added recipe “${label}”` });
      else if (o && !n) out.push({ kind: "recipe", op: "delete", k: id, label, old: o, new: null, summary: `Deleted recipe “${label}”` });
      else if (!same(o, n)) out.push({ kind: "recipe", op: "edit", k: id, label, old: o, new: n, summary: `${label}: ${describe(o, n)}` });
    }
    return out;
  }

  async function record(docId, rows, extra = {}) {
    if (!rows.length) return;
    const s = store(), at = Date.now();
    try {
      for (let i = 0; i < rows.length; i += 40) {
        const chunk = rows.slice(i, i + 40), vals = [], ph = [];
        for (const r of chunk) { ph.push("(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)"); vals.push(hex(8), ++ord, at, extra.batch || s.batch, s.user, extra.src || s.src, docId, r.kind, r.op, r.k, String(r.label).slice(0, 200), String(r.summary).slice(0, 400), r.old === null || r.old === undefined ? null : JSON.stringify(r.old), r.new === null || r.new === undefined ? null : JSON.stringify(r.new), extra.reverts && extra.reverts[r.k + "|" + r.kind] || null); }
        await a.run(`INSERT INTO changes (id, ord, at, batch, usr, src, doc, kind, op, k, label, summary, old, new, undone, reverts) VALUES ${ph.join(",")}`, vals);
      }
    } catch (e) { console.error("history: could not log a change:", e.message); }
  }

  /* ---- the one place documents are written ---- */
  const getRaw = async (id) => { const r = await a.get("SELECT data FROM docs WHERE id = ?", [id]); return r ? JSON.parse(r.data) : null; };
  async function saveDoc(id, data, extra) {
    let old = null;
    if (loggable(id)) { try { old = await getRaw(id); } catch { old = null; } }
    // strictly increasing, so two saves in the same millisecond still get different versions
    let now = Date.now();
    if (old !== null || !loggable(id)) { const cur = await a.get("SELECT updated_at FROM docs WHERE id = ?", [id]); if (cur && Number(cur.updated_at) >= now) now = Number(cur.updated_at) + 1; }
    await a.run("INSERT INTO docs (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at", [id, JSON.stringify(data), now]);
    if (loggable(id)) await record(id, diffDoc(id, old, data), extra);
    return now;
  }
  async function removeDoc(id, extra) {
    const old = loggable(id) ? await getRaw(id).catch(() => null) : null;
    await a.run("DELETE FROM docs WHERE id = ?", [id]);
    if (old) await record(id, diffDoc(id, old, null), extra);
  }
  const note = (kind, summary) => record("-", [{ kind, op: "note", k: "-", label: summary, old: null, new: null, summary }]);

  /* ---- reading the log ---- */
  function where(f, params) {
    const w = [];
    if (f.user) { w.push("usr = ?"); params.push(f.user); }
    if (f.type === "delete") w.push("op = 'delete'");
    else if (f.type === "import" || f.type === "invoice") { w.push("src = ?"); params.push(f.type); }
    else if (f.type === "price") w.push("kind = 'ingredient'");
    else if (f.type && f.type !== "all") { w.push("kind = ?"); params.push(f.type); }
    if (f.q) { w.push("LOWER(label) LIKE ?"); params.push("%" + String(f.q).toLowerCase().replace(/[%_]/g, "") + "%"); }
    if (f.before) { w.push("ord < ?"); params.push(Number(f.before)); }
    return w.length ? " WHERE " + w.join(" AND ") : "";
  }
  async function list(f, limitBatches = 40) {
    const params = [], rows = await a.all(`SELECT id, ord, at, batch, usr, src, doc, kind, op, k, label, summary, undone FROM changes${where(f, params)} ORDER BY ord DESC LIMIT 1500`, params);
    const out = [], by = new Map(); let cursor = null;
    for (const r of rows) {
      let b = by.get(r.batch);
      if (!b) { if (out.length >= limitBatches) { cursor = Number(r.ord) + 1; break; } b = { batch: r.batch, at: Number(r.at), user: r.usr, src: r.src, count: 0, undone: 0, entries: [], ord: Number(r.ord) }; by.set(r.batch, b); out.push(b); }
      b.count++; b.undone += Number(r.undone) ? 1 : 0;
      if (b.entries.length < 30) b.entries.push({ id: r.id, kind: r.kind, op: r.op, label: r.label, summary: r.summary, undone: !!Number(r.undone) });
    }
    for (const b of out) { b.undone = b.undone === b.count; b.canUndo = !b.undone && !b.entries.every((e) => e.op === "note"); }
    if (!cursor && rows.length === 1500) cursor = Number(rows[rows.length - 1].ord);
    return { batches: out, next: cursor ? cursor - 0 : null };
  }
  async function all(f) { const params = []; return a.all(`SELECT at, usr, src, kind, op, label, summary, undone FROM changes${where({ ...f, before: null }, params)} ORDER BY ord DESC LIMIT 50000`, params); }
  async function purge(days) {
    if (!days || days < 1) return 0;
    await a.run("DELETE FROM changes WHERE at < ?", [Date.now() - days * 86400000]);
  }

  /* ---- undo ---- */
  // The item's current state in a loaded document, and writing a state back.
  const slot = (docId, e) => ({ id: docId, kind: e.kind, k: e.k });
  function current(docs, e) {
    const d = docs[e.doc];
    if (e.kind === "ingredient") return d && d.book ? d.book[e.k] : undefined;
    if (e.kind === "group") return d && d.groups ? d.groups[e.k] : undefined;
    if (e.kind === "vendor") return d && d.list ? d.list[e.k] : undefined;
    if (e.kind === "menu") return d && d.list ? d.list[e.k] : undefined;
    if (e.kind === "menu-settings") return d ? d[e.k] : undefined;
    if (e.kind === "recipe") return d || undefined;
    if (e.kind === "inventory") { const o = {}; for (const p of e.k.split(",")) o[p] = d && d[p] !== undefined ? d[p] : null; return o; }
    return undefined;
  }
  function put(docs, e, value) {   // value undefined/null = remove the item
    let d = docs[e.doc];
    const del = value === null || value === undefined;
    const map = (name) => { d = docs[e.doc] = d || {}; d[name] = d[name] || {}; if (del) delete d[name][e.k]; else d[name][e.k] = value; };
    if (e.kind === "ingredient") map("book"); else if (e.kind === "group") map("groups"); else if (e.kind === "vendor" || e.kind === "menu") map("list");
    else if (e.kind === "menu-settings") { d = docs[e.doc] = d || {}; d[e.k] = value; }
    else if (e.kind === "recipe") docs[e.doc] = del ? null : value;
    else if (e.kind === "inventory") { d = docs[e.doc] = d || {}; for (const p of Object.keys(value || {})) { if (value[p] === null) delete d[p]; else d[p] = value[p]; } }
  }
  /* canWrite(docId) -> boolean. Returns { count } or throws { status, message, conflicts } */
  async function undo(batch, { canWrite, fail, byUser }) {
    const rows = await a.all("SELECT * FROM changes WHERE batch = ? ORDER BY ord", [batch]);
    if (!rows.length) throw fail(404, "That change doesn't exist (any more).");
    const todo = rows.filter((r) => !Number(r.undone));
    if (!todo.length) throw fail(409, "That change was already undone.");
    if (todo.some((r) => r.op === "note")) throw fail(409, "A restore from a backup can't be undone here. Restore the safety copy that was made first, from Account → Backup.");
    const ids = [...new Set(todo.map((r) => r.doc))];
    for (const id of ids) if (!canWrite(id)) throw fail(403, "Your role can't undo changes to this.");
    const docs = {}; for (const id of ids) docs[id] = await getRaw(id);
    const conflicts = [];
    // later entries for the same item that are not part of this batch (and not already undone) make an undo unsafe: compare the current value
    for (const r of todo) {
      const now = current(docs, r), want = r.new === null ? null : JSON.parse(r.new);
      if (!same(now === undefined ? null : now, want)) conflicts.push(`“${r.label}” has been changed again since (${r.summary.slice(0, 60)}). Undo the later change first.`);
    }
    if (conflicts.length) throw Object.assign(fail(409, conflicts.length === 1 ? conflicts[0] : `${conflicts.length} items have been changed again since: ${conflicts.slice(0, 3).map((c) => c.split(" has been")[0]).join(", ")}…`), { extra: { conflicts: conflicts.slice(0, 20) } });
    for (const r of [...todo].reverse()) put(docs, r, r.old === null ? null : JSON.parse(r.old));
    const nb = hex(6), reverts = {};
    for (const r of todo) reverts[r.k + "|" + r.kind] = r.id;
    for (const id of ids) {
      let d = docs[id]; const fix = normalizers[id];
      if (d && fix) d = docs[id] = fix(d);
      const extra = { batch: nb, src: "undo", reverts };
      if (d === null || d === undefined) await removeDoc(id, extra); else { if (id.startsWith("_")) d.updated = Date.now(); await saveDoc(id, d, extra); }
    }
    for (const r of todo) await a.run("UPDATE changes SET undone = 1 WHERE id = ?", [r.id]);
    // undoing an undo makes the changes it had reverted live again
    for (const r of todo) if (r.reverts) await a.run("UPDATE changes SET undone = 0 WHERE id = ?", [r.reverts]);
    return { count: todo.length, batch: nb };
  }

  /* ---- settings, retention and HTTP ---- */
  const getSet = async (k) => { const r = await a.get("SELECT v FROM settings WHERE k = ?", [k]); return r ? r.v : null; };
  const putSet = (k, v) => a.run("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", [k, String(v)]);
  async function settings() { const d = await getSet("history_days"), c = await getSet("history_cooks"); return { days: d === null ? 180 : Math.max(0, parseInt(d, 10) || 0), cooks: c === "1" }; }
  let timer = null;
  function start() { if (timer) return; const run = async () => { try { await purge((await settings()).days); } catch (e) { console.error("history purge failed:", e.message); } }; timer = setInterval(run, 6 * 3600 * 1000); timer.unref(); setTimeout(run, 3000).unref(); }
  const filt = (u) => ({ user: u.searchParams.get("user") || "", type: u.searchParams.get("type") || "", q: u.searchParams.get("q") || "", before: u.searchParams.get("before") || "" });
  const csv = (v) => { let t = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  async function route(req, res, p, M, me) {
    if (p !== "/api/history" && !p.startsWith("/api/history/")) return false;
    const u = new URL(req.url, "http://localhost"), staff = me.role === "admin" || me.role === "manager";
    if (p === "/api/history/settings" && M === "GET") { if (!staff) throw fail(403, "Your role can't see the history."); send(res, 200, await settings()); return true; }
    if (p === "/api/history/settings" && M === "PUT") {
      if (me.role !== "admin") throw fail(403, "Only admins can change the history settings.");
      const b = await readJson(req), days = parseInt(b.days, 10);
      if (!Number.isFinite(days) || days < 0 || days > 3650) throw fail(400, "Keep the history for 0 (forever) to 3650 days.");
      await putSet("history_days", days); await putSet("history_cooks", b.cooks ? "1" : "0"); await purge(days); send(res, 200, await settings()); return true;
    }
    if (p === "/api/history/mine" && M === "GET") {
      if (me.role !== "cook" || !(await settings()).cooks) throw fail(403, "The list of your own edits isn't switched on.");
      const rows = await a.all("SELECT at, summary, label, op, undone FROM changes WHERE usr = ? AND kind = 'recipe' ORDER BY ord DESC LIMIT 100", [me.username]);
      send(res, 200, { entries: rows.map((r) => ({ at: Number(r.at), label: r.label, summary: r.summary, op: r.op })) }); return true;
    }
    if (!staff) throw fail(403, "Your role can't see the history.");
    if (p === "/api/history" && M === "GET") {
      const r = await list(filt(u)); const users = (await a.all("SELECT DISTINCT usr FROM changes ORDER BY usr")).map((x) => x.usr).filter(Boolean);
      send(res, 200, { ...r, users, days: (await settings()).days, canUndo: true }); return true;
    }
    if (p === "/api/history/undo" && M === "POST") {
      const b = await readJson(req);
      send(res, 200, await undo(String(b.batch || ""), { canWrite: (id) => canWrite(id, me.role), fail })); return true;
    }
    if (p === "/api/history/export.csv" && M === "GET") {
      const rows = await all(filt(u));
      const body = "time,user,source,kind,action,item,summary,undone\r\n" + rows.map((r) => [new Date(Number(r.at)).toISOString(), r.usr, r.src, r.kind, r.op, r.label, r.summary, Number(r.undone) ? "yes" : ""].map(csv).join(",")).join("\r\n") + "\r\n";
      res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="foodcost-history.csv"', "Cache-Control": "no-store", ...SEC }); res.end(body); return true;
    }
    throw fail(404, "not found");
  }

  return { init, start, route, enter, setSrc, setNormalizer, saveDoc, removeDoc, note, list, all, purge, undo, diffDoc };
}
module.exports = { createHistory, fieldDiff };
