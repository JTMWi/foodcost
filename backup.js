"use strict";
/* Backup and restore (admin only).
   A backup is one gzip-compressed JSON file: every document, the pictures, the app settings and (optionally) the sign-in accounts.
   Files are kept on the server in BACKUP_DIR (default: "backups" next to the SQLite file, /data/backups in the image), a nightly
   job writes one (BACKUP_TIME, default 02:30 server time; BACKUP_KEEP, default 14; BACKUP_TIME=off turns it off), and a backup can be
   restored whole or item by item: the restore screen lists everything that already exists and lets the admin pick which version to keep.
   Routes: GET /api/backup/list, POST /api/backup/create, GET /api/backup/download/<file>, DELETE /api/backup/file/<file>,
           POST /api/backup/analyse {file}, PUT /api/backup/upload (raw file), POST /api/backup/restore */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const FORMAT = "foodcost-backup";
const NAME_RE = /^foodcost-(auto|manual|pre-restore)-\d{8}-\d{6}\.json\.gz$/;
const UPLOAD_MAX = 512 * 1024 * 1024;
const pad = (n) => String(n).padStart(2, "0");
const stamp = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const IGNORE = new Set(["updated", "updated_at"]);
const stable = (v) => JSON.stringify(v, (k, x) => {
  if (IGNORE.has(k)) return undefined;
  if (x && typeof x === "object" && !Array.isArray(x)) return Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]]));
  return x;
});
const same = (x, y) => stable(x) === stable(y);
const short = (v) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s === undefined ? "(none)" : s.length > 24 ? s.slice(0, 22) + "…" : s; };
const diffText = (cur, bak) => {
  const ks = [...new Set([...Object.keys(cur || {}), ...Object.keys(bak || {})])].filter((k) => !IGNORE.has(k) && stable(cur && cur[k]) !== stable(bak && bak[k]));
  return ks.slice(0, 4).map((k) => `${k}: ${short(cur && cur[k])} → ${short(bak && bak[k])}`).join("; ") + (ks.length > 4 ? `; +${ks.length - 4} more` : "");
};

function createBackup({ a, kind, fail, send, readJson, readRaw, SEC, dataDir, version }) {
  const DIR = process.env.BACKUP_DIR || path.join(dataDir, "backups");
  const KEEP = Math.max(1, parseInt(process.env.BACKUP_KEEP, 10) || 14);
  const TIME_RAW = (process.env.BACKUP_TIME || "02:30").trim().toLowerCase();
  const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/.test(TIME_RAW) ? TIME_RAW : null;
  const staged = new Map();   // analysed backups waiting for a restore decision

  /* ---------- reading the database into a backup ---------- */
  function stripSecrets(id, data) {
    if (id === "_import") return { ...data, mealie: data.mealie ? { ...data.mealie, token: "" } : data.mealie, staged: {} };
    if (id === "_barcode" && data.providers) return { ...data, providers: JSON.parse(JSON.stringify(data.providers), (k, v) => (k === "key" ? "" : v)) };
    return data;
  }
  async function gather(secrets, light) {
    const docs = (await a.all("SELECT id, data, updated_at FROM docs")).map((r) => {
      let d; try { d = JSON.parse(r.data); } catch { d = null; }
      return { id: r.id, data: secrets || d === null ? d : stripSecrets(r.id, d), updated_at: Number(r.updated_at) };
    }).filter((r) => r.data !== null);
    if (light) return { docs, images: (await a.all("SELECT id FROM images")), settings: await a.all("SELECT k, v FROM settings"), users: await a.all("SELECT username FROM users"), secrets: true };
    const images = (await a.all("SELECT id, mime, size, data, user_id, created_at FROM images")).map((r) => ({ id: r.id, mime: r.mime, size: r.size, data: Buffer.from(r.data).toString("base64"), user_id: r.user_id, created_at: Number(r.created_at) }));
    const settings = await a.all("SELECT k, v FROM settings");
    const users = (await a.all("SELECT id, username, name, role, pass, active, created_at, email FROM users")).map((u) => ({ ...u, pass: secrets ? u.pass : "", created_at: Number(u.created_at) }));
    return { format: FORMAT, version: 1, app: version || "", createdAt: Date.now(), secrets: !!secrets, docs, images, settings, users };
  }
  const counts = (b) => ({ docs: b.docs.length, recipes: b.docs.filter((d) => !d.id.startsWith("_")).length, images: b.images.length, users: b.users.length });
  const encode = (b) => zlib.gzipSync(Buffer.from(JSON.stringify(b)), { level: 6 });
  function decode(buf) {
    let b; try { b = JSON.parse(zlib.gunzipSync(buf).toString("utf8")); } catch { throw fail(422, "That isn't a foodcost backup file (it can't be unpacked)."); }
    if (!b || b.format !== FORMAT || !Array.isArray(b.docs) || !Array.isArray(b.images) || !Array.isArray(b.settings) || !Array.isArray(b.users)) throw fail(422, "That file isn't a foodcost backup.");
    if (b.version !== 1) throw fail(422, "That backup comes from a newer version of foodcost and can't be read here.");
    return b;
  }

  /* ---------- files on the server ---------- */
  const ensureDir = () => fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  function listFiles() {
    try {
      return fs.readdirSync(DIR).filter((f) => NAME_RE.test(f)).map((f) => { const st = fs.statSync(path.join(DIR, f)); return { name: f, kind: f.match(NAME_RE)[1], size: st.size, at: st.mtimeMs }; }).sort((x, y) => y.at - x.at);
    } catch { return []; }
  }
  async function write(kindName, secrets) {
    ensureDir();
    const b = await gather(secrets), buf = encode(b);
    let name = "", n = 0;
    do { name = `foodcost-${kindName}-${stamp(new Date(Date.now() + 1000 * n++))}.json.gz`; } while (fs.existsSync(path.join(DIR, name)));   // two in one second: use the next second's name
    const p = path.join(DIR, name);
    fs.writeFileSync(p + ".tmp", buf, { mode: 0o600 }); fs.renameSync(p + ".tmp", p);
    prune();
    return { name, kind: kindName, size: buf.length, at: Date.now(), counts: counts(b) };
  }
  function prune() {
    const files = listFiles();
    const drop = [...files.filter((f) => f.kind === "auto").slice(KEEP), ...files.filter((f) => f.kind === "pre-restore").slice(5)];
    drop.forEach((f) => { try { fs.unlinkSync(path.join(DIR, f.name)); } catch { /* already gone */ } });
  }
  const fileOf = (name) => { if (!NAME_RE.test(String(name || ""))) throw fail(400, "Not a backup file name."); const p = path.join(DIR, name); if (!fs.existsSync(p)) throw fail(404, "That backup doesn't exist (any more)."); return p; };

  /* ---------- nightly job ---------- */
  let timer = null, lastDay = "";
  function start() {
    if (!TIME || timer) return;
    const [h, m] = TIME.split(":").map(Number);
    const tick = async () => {
      const now = new Date(), day = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
      if (day === lastDay || now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
      lastDay = day;
      if (listFiles().some((f) => f.kind === "auto" && new Date(f.at).toDateString() === now.toDateString())) return;   // already done today (e.g. before a restart)
      try { const r = await write("auto", true); console.log("backup written:", r.name); } catch (e) { console.error("backup failed:", e.message); }
    };
    timer = setInterval(tick, Number(process.env.BACKUP_TICK_MS) || 60000); timer.unref();
    setTimeout(tick, 5000).unref();
  }
  const nextRun = () => { if (!TIME) return null; const [h, m] = TIME.split(":").map(Number), n = new Date(); n.setHours(h, m, 0, 0); if (n.getTime() <= Date.now()) n.setDate(n.getDate() + 1); return n.getTime(); };

  /* ---------- comparing a backup with what is here ---------- */
  async function current() {
    const g = await gather(true, true);
    const docs = Object.fromEntries(g.docs.map((d) => [d.id, d.data]));
    return { ...g, byId: docs };
  }
  // The restorable "items": ingredients, vendors, menu items, recipes, plus whole documents (inventory, nutrition settings...) and the app settings.
  function unitsOf(bundle, noSecretDocs) {
    const byId = bundle.byId || Object.fromEntries(bundle.docs.map((d) => [d.id, d.data]));
    const out = new Map();
    const add = (type, key, name, value) => out.set(type + ":" + key, { type, key, name, value });
    const P = byId._prices || {};
    Object.entries(P.book || {}).forEach(([k, v]) => add("ingredient", k, (v && v.n) || k, v));
    Object.entries(P.groups || {}).forEach(([k, v]) => add("group", k, (v && v.n) || k, v));
    Object.entries((byId._vendors || {}).list || {}).forEach(([k, v]) => add("vendor", k, (v && v.n) || (v && v.name) || k, v));
    ((byId._menu || {}).list || []).forEach((m) => m && m.id && add("menu", m.id, m.name || m.id, m));
    bundle.docs.forEach((d) => {
      if (!d.id.startsWith("_")) add("recipe", d.id, (d.data && d.data.name) || d.id, d.data);
      else if (!["_prices", "_vendors", "_menu", "_import"].includes(d.id) && !(noSecretDocs && d.id === "_barcode")) add("doc", d.id, d.id === "_inventory" ? "Inventory (stations, locations, stock, barcodes)" : d.id === "_nutrition" ? "Nutrition settings" : d.id === "_barcode" ? "Barcode services" : d.id, d.data);
    });
    const S = Object.fromEntries(bundle.settings.map((r) => [r.k, r.v]));
    Object.entries(S).forEach(([k, v]) => add("setting", k, k.startsWith("brand") ? "Appearance (" + k + ")" : k, v));
    return out;
  }
  const LABEL = { ingredient: "Ingredients", group: "Ingredient groups", vendor: "Vendors", menu: "Menu items", recipe: "Recipes", doc: "Other data", setting: "Settings" };
  function analyse(cur, bak) {
    const cu = unitsOf(cur, !bak.secrets), bu = unitsOf(bak, !bak.secrets), conflicts = [], onlyBackup = {}, onlyCurrent = {};
    let identical = 0;
    for (const [id, b] of bu) {
      const c = cu.get(id);
      if (!c) { onlyBackup[b.type] = (onlyBackup[b.type] || 0) + 1; continue; }
      if (same(c.value, b.value)) { identical++; continue; }
      const obj = (x) => x && typeof x === "object" && !Array.isArray(x);
      conflicts.push({ id, type: b.type, name: b.name, diff: obj(c.value) && obj(b.value) ? diffText(c.value, b.value) : (b.type === "setting" ? `${short(c.value)} → ${short(b.value)}` : "differs") });
    }
    for (const [id, c] of cu) if (!bu.has(id)) onlyCurrent[c.type] = (onlyCurrent[c.type] || 0) + 1;
    const curImg = new Set(cur.images.map((i) => i.id));
    const curUsers = new Set(cur.users.map((u) => u.username));
    conflicts.sort((x, y) => x.type.localeCompare(y.type) || x.name.localeCompare(y.name));
    return {
      info: { createdAt: bak.createdAt, app: bak.app, includesLogins: !!bak.secrets, counts: counts(bak) },
      identical, conflicts, labels: LABEL, onlyBackup, onlyCurrent,
      newImages: bak.images.filter((i) => !curImg.has(i.id)).length,
      newUsers: bak.users.filter((u) => !curUsers.has(u.username)).length,
    };
  }

  /* ---------- applying a backup ---------- */
  const upsertDoc = (t, id, data, at) => t.run("INSERT INTO docs (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at", [id, JSON.stringify(data), at]);
  async function apply(bak, opts) {
    const mode = opts.mode === "replace" ? "replace" : "merge";
    const def = opts.defaultChoice === "backup" ? "backup" : "current";
    const choices = opts.choices && typeof opts.choices === "object" ? opts.choices : {};
    const cur = await current();
    const cu = unitsOf(cur, !bak.secrets), bu = unitsOf(bak, !bak.secrets);
    const take = (id) => mode === "replace" || (choices[id] || def) === "backup";   // for items that exist on both sides
    const now = Date.now();
    const result = { added: {}, replaced: {}, kept: 0, images: 0, users: 0 };
    const bump = (m, t) => { m[t] = (m[t] || 0) + 1; };

    // 1. work out the new content of the three shared documents and the others
    const Pc = cur.byId._prices || { book: {}, groups: {} }, Vc = cur.byId._vendors || { list: {} }, Mc = cur.byId._menu || { list: [] };
    let book = { ...(Pc.book || {}) }, groups = { ...(Pc.groups || {}) }, vlist = { ...(Vc.list || {}) }, mlist = [...(Mc.list || [])];
    if (mode === "replace") { book = {}; groups = {}; vlist = {}; mlist = []; }
    const docWrites = [], settingWrites = [];
    for (const [id, b] of bu) {
      const c = cu.get(id), exists = !!c && mode !== "replace";
      if (exists && same(c.value, b.value)) continue;
      if (exists && !take(id)) { result.kept++; continue; }
      bump(exists ? result.replaced : result.added, b.type);
      if (b.type === "ingredient") book[b.key] = b.value;
      else if (b.type === "group") groups[b.key] = b.value;
      else if (b.type === "vendor") vlist[b.key] = b.value;
      else if (b.type === "menu") { const i = mlist.findIndex((m) => m && m.id === b.key); if (i >= 0) mlist[i] = b.value; else mlist.push(b.value); }
      else if (b.type === "recipe" || b.type === "doc") docWrites.push([b.key, b.value]);
      else if (b.type === "setting") settingWrites.push([b.key, b.value]);
    }
    const bk = bak.byId || Object.fromEntries(bak.docs.map((d) => [d.id, d.data]));
    const base = (id, fallback) => (mode === "replace" ? bk[id] || fallback : cur.byId[id] || bk[id] || fallback);
    const newDocs = [];
    if (bk._prices || mode === "replace" || cur.byId._prices) newDocs.push(["_prices", { ...base("_prices", {}), book, groups, updated: now }]);
    if (bk._vendors || mode === "replace" || cur.byId._vendors) newDocs.push(["_vendors", { ...base("_vendors", {}), list: vlist, updated: now }]);
    if (bk._menu || mode === "replace" || cur.byId._menu) newDocs.push(["_menu", { ...base("_menu", {}), list: mlist, updated: now }]);

    // 2. safety copy, then one transaction
    const safety = await write("pre-restore", true);
    await a.tx(async (t) => {
      if (mode === "replace") {
        for (const d of cur.docs) if (!["_import"].includes(d.id)) await t.run("DELETE FROM docs WHERE id = ?", [d.id]);
        await t.run("DELETE FROM images");
        await t.run("DELETE FROM settings");
        // sign-in, sessions and tokens are never replaced: an old backup must not lock the admin out
        for (const r of cur.settings.filter((s) => s.k === "login_required" || s.k === "open_role")) await t.run("INSERT INTO settings (k, v) VALUES (?, ?)", [r.k, r.v]);
      }
      for (const [id, data] of newDocs) await upsertDoc(t, id, data, now);
      for (const [id, data] of docWrites) await upsertDoc(t, id, data, now);
      for (const [k, v] of settingWrites) {
        if (k === "login_required" || k === "open_role") continue;           // access settings stay as they are
        await t.run("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", [k, v]);
      }
      const haveImg = new Set((await t.all("SELECT id FROM images")).map((r) => r.id));
      for (const i of bak.images) {
        if (haveImg.has(i.id)) continue;
        const data = Buffer.from(i.data, "base64");
        await t.run("INSERT INTO images (id, mime, size, data, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [i.id, i.mime, data.length, data, i.user_id || null, i.created_at || now]);
        result.images++;
      }
      const haveUser = new Set((await t.all("SELECT username FROM users")).map((r) => r.username));
      for (const u of bak.users) {
        if (haveUser.has(u.username) || !u.pass) continue;                    // accounts without a stored password can't be restored
        await t.run("INSERT INTO users (id, username, name, role, pass, active, created_at, email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [u.id, u.username, u.name, u.role, u.pass, u.active ? 1 : 0, u.created_at || now, u.email || null]);
        result.users++;
      }
    });
    return { ...result, safetyCopy: safety.name, mode };
  }

  /* ---------- HTTP ---------- */
  const stage = (bak, name) => {
    for (const [k, v] of staged) if (Date.now() - v.at > 30 * 60 * 1000) staged.delete(k);
    const id = crypto.randomBytes(8).toString("hex"); staged.set(id, { at: Date.now(), bak, name }); return id;
  };
  async function route(req, res, p, M, me) {
    if (p !== "/api/backup" && !p.startsWith("/api/backup/")) return false;
    if (me.role !== "admin") throw fail(403, "Only admins can make or restore backups.");
    if (p === "/api/backup/list" && M === "GET") {
      send(res, 200, { dir: DIR, files: listFiles(), schedule: TIME ? { time: TIME, keep: KEEP, next: nextRun() } : null, db: kind });
      return true;
    }
    if (p === "/api/backup/create" && M === "POST") {
      const b = await readJson(req);
      send(res, 200, await write("manual", !!b.logins)); return true;
    }
    let m = p.match(/^\/api\/backup\/download\/([^/]+)$/);
    if (m && M === "GET") {
      const fp = fileOf(decodeURIComponent(m[1])), buf = fs.readFileSync(fp);
      res.writeHead(200, { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${path.basename(fp)}"`, "Cache-Control": "no-store", ...SEC }); res.end(buf); return true;
    }
    m = p.match(/^\/api\/backup\/file\/([^/]+)$/);
    if (m && M === "DELETE") { fs.unlinkSync(fileOf(decodeURIComponent(m[1]))); send(res, 200, { ok: true }); return true; }
    if (p === "/api/backup/analyse" && M === "POST") {
      const b = await readJson(req), bak = decode(fs.readFileSync(fileOf(b.file)));
      send(res, 200, { id: stage(bak, b.file), name: b.file, ...analyse(await current(), bak) }); return true;
    }
    if (p === "/api/backup/upload" && M === "PUT") {
      const bak = decode(await readRaw(req, UPLOAD_MAX));
      send(res, 200, { id: stage(bak, "uploaded file"), name: "uploaded file", ...analyse(await current(), bak) }); return true;
    }
    if (p === "/api/backup/restore" && M === "POST") {
      const b = await readJson(req), s = staged.get(String(b.id || ""));
      if (!s) throw fail(410, "That comparison has expired. Open the backup again.");
      staged.delete(b.id);
      send(res, 200, await apply(s.bak, b)); return true;
    }
    throw fail(404, "not found");
  }

  return { route, start, write, listFiles, gather, decode, analyse, apply, DIR };
}

module.exports = { createBackup, NAME_RE };
