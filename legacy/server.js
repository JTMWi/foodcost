"use strict";
/*
 * foodcost server: serves the app, user accounts and a small key/value API.
 * Storage: SQLite file by default; PostgreSQL when DATABASE_URL=postgres://...
 *
 * Roles (enforced here, not just in the browser):
 *   admin    everything, plus user management
 *   manager  view/edit recipes, prices, vendors, menu items
 *   cook     view/edit recipes (no delete); prices, costs, vendors and menu are hidden
 *   viewer   read-only access to everything, including costs
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const createApi = require("./api");
const { createHistory } = require("./history");
const { createBrand } = require("./brand");
const { createBackup } = require("./backup");
const { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);

const PORT = Number(process.env.PORT) || 3000;
const DATABASE_URL = process.env.DATABASE_URL || "";
const SQLITE_PATH = process.env.SQLITE_PATH || "/data/app.db";
const COOKIE_SECURE = process.env.COOKIE_SECURE === "true";
const TRUST_PROXY = process.env.TRUST_PROXY === "true";
const SESSION_MS = (Number(process.env.SESSION_HOURS) || 12) * 3600 * 1000;
const MAX_BODY = 5 * 1024 * 1024;
// Recipe pictures: the browser shrinks photos before uploading (about 200-500 KB each); this is the hard limit per file.
const IMAGE_MAX = Math.max(1, Number(process.env.IMAGE_MAX_MB) || 6) * 1024 * 1024;
const IMAGE_GRACE_MS = Number(process.env.IMAGE_GRACE_MS) || 24 * 3600 * 1000;   // unused pictures are removed after this long
const IMAGE_SWEEP_MS = Number(process.env.IMAGE_SWEEP_MS) || 3600 * 1000;
const IMG_ID_RE = /^[a-f0-9]{24}$/;
// Files the browser must be able to fetch without a session (web app manifest and icons, no data).
const PUBLIC_FILES = new Set(["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]);
const PUBLIC = path.join(__dirname, "public");
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const USER_RE = /^[a-z0-9._-]{3,40}$/;
const ROLES = ["admin", "manager", "cook", "viewer"];
const MIN_PW = 8, MAX_PW = 200;
// DISABLE_LOGIN=true turns sign-in off for everyone (and locks the setting in the web UI).
// OPEN_ACCESS_ROLE is the role everyone who opens the app then gets.
const ENV_OPEN = process.env.DISABLE_LOGIN === "true";
const ENV_ROLE_RAW = (process.env.OPEN_ACCESS_ROLE || "").trim().toLowerCase();

/* ---------- database (one small SQL layer shared by SQLite and PostgreSQL) ---------- */
async function openDb() {
  let a, close, kind;
  if (DATABASE_URL) {
    if (!/^postgres(ql)?:\/\//i.test(DATABASE_URL)) throw new Error("DATABASE_URL must start with postgres:// (leave it unset to use SQLite)");
    const { Pool } = require("pg");
    const pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
    const conv = (s) => { let i = 0; return s.replace(/\?/g, () => "$" + ++i); };
    a = {
      all: async (s, p = []) => (await pool.query(conv(s), p)).rows,
      get: async (s, p = []) => (await pool.query(conv(s), p)).rows[0] || null,
      run: async (s, p = []) => { await pool.query(conv(s), p); },
      exec: async (s) => { await pool.query(s); },
      tx: async (fn) => {
        const c = await pool.connect();
        const t = { all: async (s, p = []) => (await c.query(conv(s), p)).rows, get: async (s, p = []) => (await c.query(conv(s), p)).rows[0] || null, run: async (s, p = []) => { await c.query(conv(s), p); } };
        try { await c.query("BEGIN"); const r = await fn(t); await c.query("COMMIT"); return r; } catch (e) { try { await c.query("ROLLBACK"); } catch { /* connection already gone */ } throw e; } finally { c.release(); }
      },
    };
    close = () => pool.end();
    kind = "postgres";
  } else {
    const { DatabaseSync } = require("node:sqlite");
    fs.mkdirSync(path.dirname(SQLITE_PATH), { recursive: true });
    const db = new DatabaseSync(SQLITE_PATH);
    db.exec("PRAGMA journal_mode = WAL;");
    const raw = {
      all: async (s, p = []) => db.prepare(s).all(...p),
      get: async (s, p = []) => db.prepare(s).get(...p) || null,
      run: async (s, p = []) => { db.prepare(s).run(...p); },
      exec: async (s) => { db.exec(s); },
    };
    a = require("./txgate")(raw, "BEGIN", "COMMIT", "ROLLBACK");
    close = () => db.close();
    kind = "sqlite";
  }
  await a.exec(
    "CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at BIGINT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, last_login BIGINT, email TEXT);" +
    "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at BIGINT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS throttle (k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at BIGINT NOT NULL);" +
    `CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, size INTEGER NOT NULL, data ${kind === "postgres" ? "BYTEA" : "BLOB"} NOT NULL, user_id TEXT, created_at BIGINT NOT NULL);` +
    "CREATE TABLE IF NOT EXISTS api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, scope TEXT NOT NULL, created_at BIGINT NOT NULL, last_used BIGINT, expires_at BIGINT);" +
    `CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, at BIGINT NOT NULL, usr TEXT NOT NULL, vendor TEXT NOT NULL, filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, reader TEXT NOT NULL, data ${kind === "postgres" ? "BYTEA" : "BLOB"} NOT NULL, parsed TEXT, result TEXT);`
  );
  try { await a.exec("ALTER TABLE users ADD COLUMN email TEXT"); } catch { /* column already exists */ }
  for (const col of ["totp_secret TEXT", "totp_on INTEGER NOT NULL DEFAULT 0", "totp_last BIGINT NOT NULL DEFAULT 0", "recovery TEXT"]) { try { await a.exec("ALTER TABLE users ADD COLUMN " + col); } catch { /* column already exists */ } }
  await a.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (email)");
  return { a, close, kind };
}

/* ---------- passwords and sessions ---------- */
async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(pw, salt, 64);
  return "s1$" + salt.toString("base64") + "$" + h.toString("base64");
}
async function checkPw(pw, stored) {
  const [v, s, h] = String(stored).split("$");
  if (v !== "s1" || !s || !h) return false;
  const want = Buffer.from(h, "base64");
  const got = await scrypt(pw, Buffer.from(s, "base64"), want.length);
  return crypto.timingSafeEqual(got, want);
}
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
const pubUser = (u) => ({
  id: u.id, username: u.username, name: u.name, email: u.email || "", role: u.role,
  active: !!Number(u.active), created_at: Number(u.created_at),
  last_login: u.last_login == null ? null : Number(u.last_login), twofa: !!Number(u.totp_on || 0),
});
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanEmail = (e) => String(e == null ? "" : e).trim().toLowerCase();
const validPw = (p) => typeof p === "string" && p.length >= MIN_PW && p.length <= MAX_PW;

/* ---------- who may touch which document ---------- */
const ALL = ["admin", "manager", "cook", "viewer"];
const MGR = ["admin", "manager"];
const kindOf = (id) => id === "_prices" ? "prices" : id === "_vendors" ? "vendors" : id === "_menu" ? "menu" : id.startsWith("_") ? null : "recipe";
const CAN = {
  read:   { recipe: ALL, prices: ALL, vendors: ["admin", "manager", "viewer"], menu: ["admin", "manager", "viewer"], inventory: ALL },
  write:  { recipe: ["admin", "manager", "cook"], prices: MGR, vendors: MGR, menu: MGR, inventory: ["admin", "manager", "cook"] },
  remove: { recipe: MGR, prices: MGR, vendors: MGR, menu: MGR, inventory: MGR },
};
// Cooks never receive prices: the price list is reduced to ingredient names, recipe lines lose their prices.
function forCook(kind, data) {
  if (kind === "prices") {
    const book = {};
    for (const [k, b] of Object.entries((data && data.book) || {})) book[k] = { n: b.n, price: "", pq: "", pu: "kg", gp: b.gp, nu: b.nu, al: b.al, am: b.am, dt: b.dt };
    const groups = {};
    for (const [id, g] of Object.entries((data && data.groups) || {})) groups[id] = { n: g.n, def: g.def };
    return { book, groups, updated: data.updated };
  }
  if (kind === "recipe") {
    return { ...data, items: (Array.isArray(data.items) ? data.items : []).map((it) => ({ ...it, price: "", pq: "", pu: "kg" })) };
  }
  return data;
}
// A cook's saved recipe gets its prices from the server's price list, never from the browser.
async function cookRecipe(a, data) {
  if (!Array.isArray(data.items)) throw Object.assign(new Error("recipe needs an items list"), { status: 400 });
  const row = await a.get("SELECT data FROM docs WHERE id = ?", ["_prices"]);
  const doc = row ? JSON.parse(row.data) : {};
  const book = doc.book || {};
  // A line that names a group is priced from the group's default ingredient.
  const byGroup = {};
  for (const g of Object.values(doc.groups || {})) if (g && g.n) byGroup[String(g.n).trim().toLowerCase()] = g.def;
  data.items = data.items.map((it) => {
    const o = it && typeof it === "object" ? it : {};
    if (o.t === "r") return o;   // a sub-recipe line carries no price of its own
    const nk = String(o.n || "").trim().toLowerCase();
    const b = book[nk] || (byGroup[nk] ? book[byGroup[nk]] : undefined);
    return { ...o, price: b ? b.price : "", pq: b ? b.pq : "", pu: b ? b.pu : "kg" };
  });
  return data;
}

/* ---------- http helpers ---------- */
const SEC = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  ...(process.env.COOKIE_SECURE === "true" ? { "Strict-Transport-Security": "max-age=31536000" } : {}),
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
function send(res, status, body, headers = {}) {
  const isJson = body !== null && typeof body === "object";
  res.writeHead(status, { "Content-Type": isJson ? "application/json" : "text/plain; charset=utf-8", "Cache-Control": "no-store", ...SEC, ...headers });
  res.end(body == null ? "" : isJson ? JSON.stringify(body) : body);
}
const redirect = (res, to) => { res.writeHead(302, { Location: to, ...SEC }); res.end(); };
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
        if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
        resolve(v);
      } catch { reject(Object.assign(new Error("invalid JSON object"), { status: 400 })); }
    });
    req.on("error", reject);
  });
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error("That picture is too large."), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
// Only real JPEG, PNG and WebP files are accepted (decided by the file's own bytes, never by what the client claims). SVG is refused on purpose.
function sniffImage(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
const zlib = require("zlib");
const gzCache = new Map(); // path -> { buf, gz }: text files are compressed once, not per request
const wantsGzip = (req) => !!req && /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
function serveFile(res, rel, req) {
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, "Not found");
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "Not found");
    const ext = path.extname(file);
    const type = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json" }[ext] || "application/octet-stream";
    // Our own pages and scripts are revalidated every time; vendor libraries and icons may be cached for a day.
    const own = ext === ".html" || (ext === ".js" && !file.includes(path.sep + "vendor" + path.sep));
    const headers = { "Content-Type": type, "Cache-Control": own ? "no-cache" : "public, max-age=86400", Vary: "Accept-Encoding", ...SEC };
    let out = buf;
    if ((ext === ".html" || ext === ".js") && buf.length > 1024 && wantsGzip(req)) {
      let c = gzCache.get(file);
      if (!c || !c.buf.equals(buf)) { c = { buf, gz: zlib.gzipSync(buf, { level: 9 }) }; gzCache.set(file, c); }
      out = c.gz; headers["Content-Encoding"] = "gzip";
    }
    headers["Content-Length"] = out.length;
    res.writeHead(200, headers);
    res.end(out);
  });
}
const docLocks = new Map(); // one save at a time per document, so the version check and the write can't interleave
async function withDocLock(id, fn) {
  const prev = docLocks.get(id) || Promise.resolve();
  let done; const mine = new Promise((r) => (done = r));
  const tail = prev.then(() => mine); docLocks.set(id, tail);
  await prev;
  try { return await fn(); } finally { done(); if (docLocks.get(id) === tail) docLocks.delete(id); }
}
const fail = (status, msg, extra) => Object.assign(new Error(msg), { status, extra });
/* Behind a proxy the client's own X-Forwarded-For entries come first and each proxy appends the address it saw, so the
   leftmost value can be made up by the client. Count from the right: PROXY_HOPS proxies (default 1) are trusted. */
const PROXY_HOPS = Math.max(1, Number(process.env.PROXY_HOPS) || 1);
const clientIp = (req) => {
  if (TRUST_PROXY) {
    const l = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (l.length) return l[Math.max(0, l.length - PROXY_HOPS)];
  }
  return req.socket.remoteAddress || "?";
};

/* login throttling: per IP+username, per IP and per IP for bad API tokens, 10-minute window. Kept in the database (table throttle, keys hashed)
   so a restart doesn't reset it and several containers share it. */
const THROTTLE_MS = 600000;
const makeThrottle = (a) => ({
  async blocked(k, limit) { const e = await a.get("SELECT n, reset_at FROM throttle WHERE k = ?", [sha(k)]); return !!e && Number(e.reset_at) > Date.now() && Number(e.n) >= limit; },
  async miss(k) {
    const now = Date.now(), until = now + THROTTLE_MS;
    await a.run("INSERT INTO throttle (k, n, reset_at) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = CASE WHEN throttle.reset_at < ? THEN 1 ELSE throttle.n + 1 END, reset_at = CASE WHEN throttle.reset_at < ? THEN ? ELSE throttle.reset_at END", [sha(k), until, now, now, until]);
  },
  async clear(k) { await a.run("DELETE FROM throttle WHERE k = ?", [sha(k)]); },
  async sweep() { await a.run("DELETE FROM throttle WHERE reset_at < ?", [Date.now()]); },
});

async function main() {
  const { a, close, kind } = await openDb();
  const { blocked, miss, clear: clearMiss, sweep: sweepThrottle } = makeThrottle(a);
  const DUMMY = await hashPw("not-a-real-password");
  const canWrite = (id, role) => { const k = kindOf(id); return k ? CAN.write[k].includes(role) : id === "_inventory" ? ["admin", "manager"].includes(role) : false; };
  const hist = createHistory({ a, fail, send, readJson, canWrite, SEC });
  await hist.init(); hist.start();
  const api = createApi({ a, fail, send, readJson, readRaw, CAN, sniffImage, IMAGE_MAX, IMG_ID_RE, ID_RE, SEC, hist, dataDir: path.dirname(SQLITE_PATH) });
  const TFA = require("./twofactor");
  const { seal, unseal } = require("./secret")(path.dirname(SQLITE_PATH), fail);
const brand = createBrand({ a, fail, send, readJson, readRaw, sniffImage, SEC });
  const backup = createBackup({ hist, a, kind, fail, send, readJson, readRaw, SEC, dataDir: path.dirname(SQLITE_PATH), version: require("./package.json").version });
  backup.start();
  if (ENV_ROLE_RAW && !ROLES.includes(ENV_ROLE_RAW)) throw new Error("OPEN_ACCESS_ROLE must be one of: " + ROLES.join(", "));
  const ENV_ROLE = ENV_ROLE_RAW || "manager";

  /* sign-in setting: forced by the environment, otherwise stored in the database (default: sign-in required) */
  async function authCfg() {
    if (ENV_OPEN) return { loginRequired: false, openRole: ENV_ROLE, locked: true };
    const s = Object.fromEntries((await a.all("SELECT k, v FROM settings")).map((r) => [r.k, r.v]));
    return { loginRequired: s.login_required !== "false", openRole: ROLES.includes(s.open_role) ? s.open_role : "manager", locked: false };
  }
  const putSetting = (k, v) => a.run("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", [k, v]);

  const getUser = (id) => a.get("SELECT * FROM users WHERE id = ?", [id]);
  const activeAdmins = async (exceptId) =>
    Number((await a.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1" + (exceptId ? " AND id <> ?" : ""), exceptId ? [exceptId] : [])).n);
  const dropSessions = (userId, exceptToken) =>
    exceptToken ? a.run("DELETE FROM sessions WHERE user_id = ? AND token <> ?", [userId, exceptToken]) : a.run("DELETE FROM sessions WHERE user_id = ?", [userId]);
  const newUser = async ({ username, name, email, role, password }) => {
    const id = "u" + crypto.randomBytes(8).toString("hex");
    await a.run("INSERT INTO users (id, username, name, email, role, pass, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
      [id, username, name, email || null, role, await hashPw(password), Date.now()]);
    return id;
  };

  /* command line: docker compose exec app node server.js reset-password <username> */
  if (process.argv[2] === "reset-password") {
    const un = String(process.argv[3] || "").toLowerCase();
    const u = await a.get("SELECT * FROM users WHERE username = ?", [un]);
    if (!u) { console.error("No such user: " + un); await close(); process.exit(1); }
    const pw = crypto.randomBytes(9).toString("base64url");
    await a.run("UPDATE users SET pass = ?, active = 1 WHERE id = ?", [await hashPw(pw), u.id]);
    await dropSessions(u.id);
    console.log(`New password for ${un}: ${pw}`);
    await close(); process.exit(0);
  }

  /* command line: docker compose exec app node server.js reset-2fa <username> (for a locked-out admin) */
  if (process.argv[2] === "reset-2fa") {
    const un = String(process.argv[3] || "").toLowerCase();
    const u = await a.get("SELECT * FROM users WHERE username = ?", [un]);
    if (!u) { console.error("No such user: " + un); await close(); process.exit(1); }
    await a.run("UPDATE users SET totp_on = 0, totp_secret = NULL, totp_last = 0, recovery = NULL WHERE id = ?", [u.id]);
    await dropSessions(u.id);
    console.log(`Two-step sign-in is off for ${un}.`);
    await close(); process.exit(0);
  }

  /* first start: create an admin */
  if (Number((await a.get("SELECT COUNT(*) AS n FROM users")).n) === 0) {
    const username = (process.env.ADMIN_USER || "admin").trim().toLowerCase();
    let pw = process.env.ADMIN_PASSWORD || "";
    const generated = !pw;
    if (generated) pw = crypto.randomBytes(9).toString("base64url");
    if (!USER_RE.test(username)) throw new Error("ADMIN_USER must be 3-40 characters: a-z, 0-9, . _ -");
    if (!validPw(pw)) throw new Error(`ADMIN_PASSWORD must be ${MIN_PW}-${MAX_PW} characters`);
    const email = cleanEmail(process.env.ADMIN_EMAIL);
    if (email && !EMAIL_RE.test(email)) throw new Error("ADMIN_EMAIL is not a valid email address");
    await newUser({ username, name: (process.env.ADMIN_NAME || "").trim() || "Administrator", email, role: "admin", password: pw });
    console.log(`Created first admin "${username}"` + (generated ? ` with password: ${pw}  (change it on the Account tab)` : " with the password from ADMIN_PASSWORD"));
  }

  if (ENV_OPEN) console.log(`WARNING: sign-in is turned off (DISABLE_LOGIN=true). Everyone who can reach this app is treated as "${ENV_ROLE}". Make sure access is controlled elsewhere.`);

  async function sessionOf(req) {
    const m = /(?:^|;\s*)sid=([A-Za-z0-9_-]{20,100})/.exec(req.headers.cookie || "");
    if (!m) return null;
    const row = await a.get("SELECT s.token AS token, s.expires_at AS expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?", [sha(m[1])]);
    const now = Date.now();
    if (!row || Number(row.expires_at) < now || !Number(row.active)) return null;
    if (Number(row.expires_at) - now < SESSION_MS - 300000) await a.run("UPDATE sessions SET expires_at = ? WHERE token = ?", [now + SESSION_MS, row.token]);
    return { user: pubUser(row), token: row.token };
  }
  /* personal API tokens: "Authorization: Bearer fc_...", only for /api/v1 */
  async function tokenAuth(req) {
    const m = /^Bearer\s+(fc_[A-Za-z0-9_-]{20,100})$/.exec(String(req.headers.authorization || "").trim());
    if (!m) return null;
    const row = await a.get("SELECT t.id AS tid, t.name AS tname, t.scope AS tscope, t.expires_at AS texp, t.last_used AS tlast, u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ?", [sha(m[1])]);
    const now = Date.now();
    if (!row || !Number(row.active) || (row.texp != null && Number(row.texp) < now)) return null;
    if (row.tlast == null || now - Number(row.tlast) > 60000) await a.run("UPDATE api_tokens SET last_used = ? WHERE id = ?", [now, row.tid]);
    return { user: pubUser(row), token: null, api: { scope: row.tscope, name: row.tname } };
  }
  const tokenOut = (t) => ({ id: t.id, name: t.name, scope: t.scope, prefix: t.prefix, created_at: Number(t.created_at), last_used: t.last_used == null ? null : Number(t.last_used), expires_at: t.expires_at == null ? null : Number(t.expires_at), ...(t.username ? { owner: t.username } : {}) });
  const cookie = (token, maxAge) => `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${COOKIE_SECURE ? "; Secure" : ""}`;

  /* a stolen session must not be able to guess the password or a code at full speed: 10 misses per 10 minutes per account */
  const pwGuard = async (id) => { if (await blocked("pw|" + id, 10)) throw fail(429, "Too many wrong attempts. Try again in a few minutes."); };
  async function handleApi(req, res, p, s, cfg) {
    const me = s.user, M = req.method;
    if (p === "/api/me" && M === "GET") return send(res, 200, { ...me, open: !!me.open, openAccess: !cfg.loginRequired });
    if (p === "/api/logout" && M === "POST") {
      if (!s.token) return send(res, 204, null);
      await a.run("DELETE FROM sessions WHERE token = ?", [s.token]);
      return send(res, 204, null, { "Set-Cookie": cookie("", 0) });
    }
    if (p === "/api/me/password" && M === "POST") {
      if (me.open) throw fail(400, "Sign in with your own account to change a password.");
      const b = await readJson(req);
      const row = await getUser(me.id);
      await pwGuard(me.id);
      if (!(await checkPw(String(b.current || "").slice(0, MAX_PW), row.pass))) { await miss("pw|" + me.id); throw fail(400, "Your current password is wrong."); }
      if (!validPw(b.next)) throw fail(400, `The new password must be ${MIN_PW}-${MAX_PW} characters.`);
      await a.run("UPDATE users SET pass = ? WHERE id = ?", [await hashPw(b.next), me.id]);
      await dropSessions(me.id, s.token);
      return send(res, 204, null);
    }

    if (p === "/api/me/2fa" || p.startsWith("/api/me/2fa/")) {
      if (me.open) throw fail(400, "Sign in with your own account to use two-step sign-in.");
      const row = await getUser(me.id), sub = p.slice("/api/me/2fa".length);
      if (sub === "" && M === "GET") return send(res, 200, { enabled: !!Number(row.totp_on), recoveryLeft: row.recovery ? JSON.parse(row.recovery).length : 0 });
      if (M !== "POST") throw fail(405, "Method not allowed.");
      const b = await readJson(req);
      const needPw = async () => { await pwGuard(me.id); if (!(await checkPw(String(b.password || "").slice(0, MAX_PW), row.pass))) { await miss("pw|" + me.id); throw fail(400, "Your password is wrong."); } };
      const needCode = async () => {   // a current authenticator code or a recovery code
        const code = String(b.code || "").trim(), st = TFA.verify(unseal(row.totp_secret), code, row.totp_last);
        if (st) { await a.run("UPDATE users SET totp_last = ? WHERE id = ? AND totp_last < ?", [st, row.id, st]); return; }
        const hs = JSON.parse(row.recovery || "[]"), i = TFA.findRecovery(hs, code);
        if (i < 0) { await miss("pw|" + me.id); throw fail(400, "That code is wrong or was already used."); }
        hs.splice(i, 1); await a.run("UPDATE users SET recovery = ? WHERE id = ?", [JSON.stringify(hs), row.id]);
      };
      if (sub === "/start") {
        if (Number(row.totp_on)) throw fail(400, "Two-step sign-in is already on.");
        await needPw();
        const secret = TFA.newSecret();
        await a.run("UPDATE users SET totp_secret = ?, totp_on = 0, totp_last = 0 WHERE id = ?", [seal(secret), me.id]);
        const issuer = ((await brand.load()).name || "foodcost").replace(/[:\/]/g, " ");
        return send(res, 200, { secret: secret.match(/.{1,4}/g).join(" "), uri: TFA.uri(issuer, row.username, secret) });
      }
      if (sub === "/enable") {
        if (Number(row.totp_on)) throw fail(400, "Two-step sign-in is already on.");
        if (!row.totp_secret) throw fail(400, "Start the setup first.");
        const st = TFA.verify(unseal(row.totp_secret), b.code, 0);
        if (!st) throw fail(400, "That code is wrong. Check the time on your phone and try the next code.");
        const rc = TFA.recoveryCodes();
        await a.run("UPDATE users SET totp_on = 1, totp_last = ?, recovery = ? WHERE id = ?", [st, JSON.stringify(rc.hashes), me.id]);
        await dropSessions(me.id, s.token);
        await hist.note("users", `User ${row.username}: two-step sign-in turned on`);
        return send(res, 200, { recovery: rc.plain });
      }
      if (!Number(row.totp_on)) throw fail(400, "Two-step sign-in is not on.");
      if (sub === "/disable") {
        await needPw(); await needCode();
        await a.run("UPDATE users SET totp_on = 0, totp_secret = NULL, totp_last = 0, recovery = NULL WHERE id = ?", [me.id]);
        await hist.note("users", `User ${row.username}: two-step sign-in turned off`);
        return send(res, 204, null);
      }
      if (sub === "/recovery") {
        await needPw(); await needCode();
        const rc = TFA.recoveryCodes();
        await a.run("UPDATE users SET recovery = ? WHERE id = ?", [JSON.stringify(rc.hashes), me.id]);
        return send(res, 200, { recovery: rc.plain });
      }
      throw fail(404, "Not found.");
    }

    if (p === "/api/tokens" || p.startsWith("/api/tokens/")) {
      if (me.open) throw fail(400, "Sign in with your own account to manage API tokens.");
      if (p === "/api/tokens" && M === "GET") {
        const all = me.role === "admin" && new URL(req.url, "http://localhost").searchParams.get("all") === "1";
        const rows = all
          ? await a.all("SELECT t.*, u.username AS username FROM api_tokens t JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC")
          : await a.all("SELECT * FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC", [me.id]);
        return send(res, 200, rows.map(tokenOut));
      }
      if (p === "/api/tokens" && M === "POST") {
        const b = await readJson(req);
        const name = String(b.name == null ? "" : b.name).trim();
        if (!name || name.length > 60) throw fail(400, "Give the token a name of 1 to 60 characters.");
        if (b.scope !== "read" && b.scope !== "write") throw fail(400, "scope must be read or write.");
        let exp = null;
        if (b.expiresInDays != null && b.expiresInDays !== "") {
          const d = Number(b.expiresInDays);
          if (!Number.isInteger(d) || d < 1 || d > 3650) throw fail(400, "expiresInDays must be a whole number from 1 to 3650, or empty for no expiry.");
          exp = Date.now() + d * 86400000;
        }
        if (Number((await a.get("SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?", [me.id])).n) >= 25) throw fail(400, "You already have 25 tokens. Revoke one you no longer use.");
        const token = "fc_" + crypto.randomBytes(24).toString("base64url"), id = "t" + crypto.randomBytes(8).toString("hex");
        await a.run("INSERT INTO api_tokens (id, user_id, name, hash, prefix, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, me.id, name, sha(token), token.slice(0, 8), b.scope, Date.now(), exp]);
        return send(res, 201, { ...tokenOut({ id, name, scope: b.scope, prefix: token.slice(0, 8), created_at: Date.now(), last_used: null, expires_at: exp }), token });
      }
      const tm = /^\/api\/tokens\/(t[a-f0-9]{16})$/.exec(p);
      if (tm && M === "DELETE") {
        const row = await a.get("SELECT * FROM api_tokens WHERE id = ?", [tm[1]]);
        if (!row || (row.user_id !== me.id && me.role !== "admin")) throw fail(404, "Token not found.");
        await a.run("DELETE FROM api_tokens WHERE id = ?", [tm[1]]);
        return send(res, 204, null);
      }
      throw fail(404, "not found");
    }

    if (p === "/api/images" && M === "POST") {
      if (!CAN.write.recipe.includes(me.role)) throw fail(403, "Your role can't add pictures.");
      const buf = await readRaw(req, IMAGE_MAX);
      const mime = sniffImage(buf);
      if (!mime) throw fail(400, "That file isn't a JPEG, PNG or WebP picture.");
      const id = crypto.randomBytes(12).toString("hex");
      await a.run("INSERT INTO images (id, mime, size, data, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [id, mime, buf.length, buf, me.id === "open" ? null : me.id, Date.now()]);
      return send(res, 201, { id });
    }
    let im = /^\/api\/images\/([a-f0-9]{24})$/.exec(p);
    if (im && M === "GET") {
      if (!CAN.read.recipe.includes(me.role)) throw fail(403, "Your role can't view pictures.");
      const row = await a.get("SELECT mime, data FROM images WHERE id = ?", [im[1]]);
      if (!row) throw fail(404, "Picture not found.");
      const data = Buffer.from(row.data);
      res.writeHead(200, { "Content-Type": row.mime, "Content-Length": data.length, "Cache-Control": "private, max-age=31536000, immutable", ...SEC });
      return res.end(data);
    }
    if (p === "/api/docs" && M === "GET") {
      const out = [];
      for (const r of await a.all("SELECT id, data, updated_at FROM docs ORDER BY id")) {
        const k = kindOf(r.id);
        if (!k || !CAN.read[k].includes(me.role)) continue;
        let data = JSON.parse(r.data);
        if (me.role === "cook") data = forCook(k, data);
        out.push({ id: r.id, data, v: Number(r.updated_at) });
      }
      return send(res, 200, out);
    }
    if (p === "/api/docs/_prices" && M === "PATCH") {
      if (!CAN.write.prices.includes(me.role)) throw fail(403, "Your role can't change this.");
      const patch = await readJson(req);
      const out = await withDocLock("_prices", async () => {
        const row = await a.get("SELECT data FROM docs WHERE id = ?", ["_prices"]);
        const r = api.applyPricePatch(row ? JSON.parse(row.data) : { book: {}, groups: {} }, patch);
        if (r.conflicts) {
          const last = await a.get("SELECT usr, at FROM changes WHERE doc = ? ORDER BY ord DESC LIMIT 1", ["_prices"]).catch(() => null);
          throw fail(409, "Someone else changed " + r.conflicts.slice(0, 3).join(", ") + (r.conflicts.length > 3 ? " and more" : "") + " since you opened the price list.", { conflict: true, keys: r.conflicts, current: r.current, by: last ? last.usr : null, at: last ? Number(last.at) : null });
        }
        const v = await hist.saveDoc("_prices", r.doc);
        return { v, doc: r.doc };
      });
      return send(res, 200, { v: out.v, book: out.doc.book, groups: out.doc.groups }, { "X-Doc-Version": String(out.v) });
    }
    let m = /^\/api\/docs\/([^/]+)$/.exec(p);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!ID_RE.test(id)) throw fail(400, "invalid id");
      const k = kindOf(id);
      if (!k) throw fail(403, "reserved id");
      if (M === "PUT") {
        if (!CAN.write[k].includes(me.role)) throw fail(403, "Your role can't change this.");
        let data = await readJson(req);
        if (me.role === "cook" && k === "recipe") data = await cookRecipe(a, data);
        // Optimistic concurrency: a browser that sends the version it loaded is refused when someone saved the document since.
        const want = req.headers["x-doc-version"] === undefined ? null : Number(req.headers["x-doc-version"]);
        const v = await withDocLock(id, async () => {
          if (want !== null) {
            const cur = await a.get("SELECT updated_at FROM docs WHERE id = ?", [id]);
            if (cur && Number(cur.updated_at) !== want) {
              const last = await a.get("SELECT usr, at FROM changes WHERE doc = ? ORDER BY ord DESC LIMIT 1", [id]).catch(() => null);
              throw fail(409, "Someone else saved this since you opened it.", { conflict: true, version: Number(cur.updated_at), by: last ? last.usr : null, at: last ? Number(last.at) : Number(cur.updated_at) });
            }
          }
          return hist.saveDoc(id, data);
        });
        return send(res, 204, null, { "X-Doc-Version": String(v) });
      }
      if (M === "DELETE") {
        if (!CAN.remove[k].includes(me.role)) throw fail(403, "Your role can't delete this.");
        await hist.removeDoc(id);
        return send(res, 204, null);
      }
      throw fail(405, "method not allowed");
    }

    if (await brand.adminRoute(req, res, p, M, me)) return;
    if (await backup.route(req, res, p, M, me)) return;
    if (await hist.route(req, res, p, M, me)) return;

    if (p === "/api/settings") {
      if (me.role !== "admin") throw fail(403, "Only admins can change settings.");
      if (M === "GET") return send(res, 200, { loginRequired: cfg.loginRequired, openRole: cfg.openRole, locked: cfg.locked });
      if (M === "PUT") {
        if (cfg.locked) throw fail(409, "Sign-in is turned off by the DISABLE_LOGIN environment variable, so it can't be changed here.");
        const b = await readJson(req);
        if (typeof b.loginRequired !== "boolean" || !ROLES.includes(b.openRole)) throw fail(400, "Invalid settings.");
        await putSetting("login_required", b.loginRequired ? "true" : "false");
        await putSetting("open_role", b.openRole);
        await hist.note("settings", b.loginRequired ? "Sign-in is required" : `Sign-in turned off: visitors get the ${b.openRole} role`);
        return send(res, 204, null);
      }
      throw fail(405, "method not allowed");
    }

    /* ----- user management (admin only) ----- */
    if (p === "/api/users" || p.startsWith("/api/users/")) {
      if (me.role !== "admin") throw fail(403, "Only admins can manage users.");
      if (p === "/api/users" && M === "GET")
        return send(res, 200, (await a.all("SELECT * FROM users ORDER BY username")).map(pubUser));
      if (p === "/api/users" && M === "POST") {
        const b = await readJson(req);
        const username = String(b.username || "").trim().toLowerCase();
        const name = String(b.name || "").trim().slice(0, 80) || username;
        if (!USER_RE.test(username)) throw fail(400, "Username: 3-40 characters, a-z, 0-9, . _ -");
        if (!ROLES.includes(b.role)) throw fail(400, "Choose a role.");
        const email = cleanEmail(b.email);
        if (email && (!EMAIL_RE.test(email) || email.length > 120)) throw fail(400, "That email address isn't valid.");
        if (email && (await a.get("SELECT id FROM users WHERE email = ?", [email]))) throw fail(409, "That email address is already used.");
        if (!validPw(b.password)) throw fail(400, `The password must be ${MIN_PW}-${MAX_PW} characters.`);
        if (await a.get("SELECT id FROM users WHERE username = ?", [username])) throw fail(409, "That username is taken.");
        await newUser({ username, name, email, role: b.role, password: b.password });
        await hist.note("users", `User ${username} added as ${b.role}`);
        return send(res, 204, null);
      }
      m = /^\/api\/users\/([A-Za-z0-9]+)\/2fa\/reset$/.exec(p);
      if (m && M === "POST") {   // an admin helps someone who lost their phone and recovery codes
        const t = await getUser(m[1]); if (!t) throw fail(404, "No such user.");
        await a.run("UPDATE users SET totp_on = 0, totp_secret = NULL, totp_last = 0, recovery = NULL WHERE id = ?", [t.id]);
        await dropSessions(t.id);
        await hist.note("users", `User ${t.username}: two-step sign-in reset by ${me.username}`);
        return send(res, 204, null);
      }
      m = /^\/api\/users\/([A-Za-z0-9]+)$/.exec(p);
      if (!m) throw fail(404, "not found");
      const t = await getUser(m[1]);
      if (!t) throw fail(404, "No such user.");
      const self = t.id === me.id;
      if (M === "PATCH") {
        const b = await readJson(req);
        const sets = [], vals = []; let drop = false;
        if (b.name !== undefined) {
          const n = String(b.name).trim().slice(0, 80);
          if (!n) throw fail(400, "Name can't be empty.");
          sets.push("name = ?"); vals.push(n);
        }
        if (b.email !== undefined) {
          const e = cleanEmail(b.email);
          if (e && (!EMAIL_RE.test(e) || e.length > 120)) throw fail(400, "That email address isn't valid.");
          if (e && (await a.get("SELECT id FROM users WHERE email = ? AND id <> ?", [e, t.id]))) throw fail(409, "That email address is already used.");
          sets.push("email = ?"); vals.push(e || null);
        }
        if (b.role !== undefined && b.role !== t.role) {
          if (!ROLES.includes(b.role)) throw fail(400, "Unknown role.");
          if (self) throw fail(400, "You can't change your own role.");
          if (t.role === "admin" && (await activeAdmins(t.id)) < 1) throw fail(400, "There must be at least one active admin.");
          sets.push("role = ?"); vals.push(b.role);
        }
        if (b.active !== undefined && !!b.active !== !!Number(t.active)) {
          if (!b.active) {
            if (self) throw fail(400, "You can't deactivate yourself.");
            if (t.role === "admin" && (await activeAdmins(t.id)) < 1) throw fail(400, "There must be at least one active admin.");
            drop = true;
          }
          sets.push("active = ?"); vals.push(b.active ? 1 : 0);
        }
        if (b.password !== undefined) {
          if (!validPw(b.password)) throw fail(400, `The password must be ${MIN_PW}-${MAX_PW} characters.`);
          sets.push("pass = ?"); vals.push(await hashPw(b.password));
          drop = !self || drop;
        }
        if (sets.length) await a.run(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`, [...vals, t.id]);
        if (drop) await dropSessions(t.id);
        const what = [b.role !== undefined && b.role !== t.role ? `role ${t.role} \u2192 ${b.role}` : "", b.active !== undefined && !!b.active !== !!Number(t.active) ? (b.active ? "activated" : "deactivated") : "", b.password !== undefined ? "password reset" : ""].filter(Boolean);
        if (what.length) await hist.note("users", `User ${t.username}: ${what.join(", ")}`);
        return send(res, 204, null);
      }
      if (M === "DELETE") {
        if (self) throw fail(400, "You can't delete yourself.");
        if (t.role === "admin" && (await activeAdmins(t.id)) < 1) throw fail(400, "There must be at least one active admin.");
        await dropSessions(t.id);
        await a.run("DELETE FROM api_tokens WHERE user_id = ?", [t.id]);
        await a.run("DELETE FROM users WHERE id = ?", [t.id]);
        await hist.note("users", `User ${t.username} deleted`);
        return send(res, 204, null);
      }
    }
    throw fail(404, "not found");
  }

  const server = http.createServer(async (req, res) => {
    try {
      const p = new URL(req.url, "http://localhost").pathname;
      const M = req.method;
      if (p === "/healthz") { await a.get("SELECT 1 AS ok"); return send(res, 200, { ok: true, db: kind }); }

      // Browsers send this header only from our own pages; with SameSite=Strict cookies it blocks cross-site requests.
      // Requests with an API token carry no cookie, so there is nothing for another site to ride on.
      const bearer = /^Bearer\s/i.test(String(req.headers.authorization || "")) && p.startsWith("/api/v1/");
      if (M !== "GET" && M !== "HEAD" && !bearer && req.headers["x-requested-with"] !== "recipe-app") throw fail(403, "forbidden");

      // The API description and its documentation page are public (they contain no data).
      if (M === "GET" && p === "/api/v1/openapi.json") return await api.handle(req, res, p, {});
      if (M === "GET" && (p === "/api-docs" || p === "/api-docs/")) return serveFile(res, "api-docs.html", req);

      if (await brand.publicRoute(req, res, p, M)) return;
      if ((M === "GET" || M === "HEAD") && PUBLIC_FILES.has(p)) return serveFile(res, p.slice(1), req);

      if (p === "/api/login" && M === "POST") {
        const b = await readJson(req);
        const un = String(b.username || "").trim().toLowerCase().slice(0, 120);
        const ip = clientIp(req), k1 = ip + "|" + un, k2 = ip;
        if (await blocked(k1, 5) || await blocked(k2, 30)) throw fail(429, "Too many attempts. Try again in a few minutes.");
        const u = await a.get("SELECT * FROM users WHERE username = ? OR email = ?", [un, un]);
        const ok = await checkPw(String(b.password || "").slice(0, MAX_PW), u ? u.pass : DUMMY);
        if (!u || !ok || !Number(u.active)) { await miss(k1); await miss(k2); throw fail(401, "Wrong username or password."); }
        if (Number(u.totp_on)) {   // second step: an authenticator code or a recovery code
          const code = String(b.code || "").trim();
          if (!code) return send(res, 200, { needCode: true });
          let good = false;
          const st = TFA.verify(unseal(u.totp_secret), code, u.totp_last);
          if (st) { await a.run("UPDATE users SET totp_last = ? WHERE id = ? AND totp_last < ?", [st, u.id, st]); good = true; }
          else {
            const hs = JSON.parse(u.recovery || "[]"), i = TFA.findRecovery(hs, code);
            if (i >= 0) { hs.splice(i, 1); await a.run("UPDATE users SET recovery = ? WHERE id = ?", [JSON.stringify(hs), u.id]); good = true; await hist.note("users", `User ${u.username}: signed in with a recovery code (${hs.length} left)`); }
          }
          if (!good) { await miss(k1); await miss(k2); throw fail(401, "That code is wrong or was already used."); }
        }
        await clearMiss(k1);
        await a.run("UPDATE users SET last_login = ? WHERE id = ?", [Date.now(), u.id]);
        const token = crypto.randomBytes(32).toString("base64url");
        await a.run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", [sha(token), u.id, Date.now() + SESSION_MS]);
        return send(res, 200, pubUser(u), { "Set-Cookie": cookie(token, Math.floor(SESSION_MS / 1000)) });
      }

      if (bearer) {
        const ip = clientIp(req);
        if (await blocked("tok|" + ip, 30)) throw fail(429, "Too many invalid tokens. Try again in a few minutes.");
        const t = await tokenAuth(req);
        if (!t) { await miss("tok|" + ip); return send(res, 401, { error: "Invalid, expired or revoked API token." }, { "WWW-Authenticate": 'Bearer realm="foodcost"' }); }
        if (t.api.scope === "read" && M !== "GET" && M !== "HEAD") throw fail(403, "This token is read-only.");
        hist.enter(t.user.username, "api");
        return await api.handle(req, res, p, { me: t.user, scope: t.api.scope, tokenName: t.api.name });
      }
      const real = await sessionOf(req);
      if (p === "/login" || p === "/login.html") return real ? redirect(res, "/") : serveFile(res, "login.html", req);
      const cfg = await authCfg();
      // With sign-in off, visitors without a session act as a built-in "open access" user with the configured role.
      const s = real || (cfg.loginRequired ? null : { user: { id: "open", username: "", name: "Open access", email: "", role: cfg.openRole, active: true, open: true }, token: null });
      if (!s) return p.startsWith("/api/") ? send(res, 401, { error: "Not signed in." }) : redirect(res, "/login");
      hist.enter(s.user.username || "", "ui");
      if (p.startsWith("/api/v1/")) return await api.handle(req, res, p, { me: s.user, scope: "write", tokenName: null });
      if (p.startsWith("/api/")) return await handleApi(req, res, p, s, cfg);

      if (M !== "GET" && M !== "HEAD") return send(res, 405, "Method not allowed");
      if (p === "/" || p === "/index.html") return serveFile(res, "index.html", req);
      if (p.startsWith("/vendor/") || p === "/nutrition-calc.js" || p === "/allergen-calc.js" || p === "/cost-calc.js" || /^\/[a-z]+-ui\.js$/.test(p)) return serveFile(res, p.slice(1), req);
      return send(res, 404, "Not found");
    } catch (e) {
      const status = e.status || (e instanceof URIError ? 400 : 500);
      if (e instanceof URIError) e.message = "bad request";
      if (status === 500) console.error(e);
      send(res, status, { error: status === 500 ? "Server error." : e.message, ...(status !== 500 && e.extra ? e.extra : {}) });
    }
  });
  /* Pictures that no recipe uses any more (a removed photo, a deleted recipe, an abandoned upload) are deleted after a grace period. */
  async function sweepImages() {
    const old = await a.all("SELECT id FROM images WHERE created_at < ?", [Date.now() - IMAGE_GRACE_MS]);
    if (!old.length) return 0;
    const used = new Set();
    for (const r of await a.all("SELECT id, data FROM docs")) {
      if (kindOf(r.id) !== "recipe") continue;
      let d; try { d = JSON.parse(r.data); } catch { continue; }
      for (const ph of Array.isArray(d.photos) ? d.photos : []) if (ph && ph.id) used.add(String(ph.id));
      for (const st of Array.isArray(d.steps) ? d.steps : []) if (st && st.img) used.add(String(st.img));
    }
    let n = 0;
    for (const { id } of old) if (!used.has(id)) { await a.run("DELETE FROM images WHERE id = ?", [id]); n++; }
    return n;
  }
  const imgSweep = setInterval(() => { sweepImages().then((n) => { if (n) console.log(`Removed ${n} unused picture(s)`); }).catch((e) => console.error("picture cleanup failed:", e.message)); }, IMAGE_SWEEP_MS);
  imgSweep.unref();
  const sweep = setInterval(() => {
    const now = Date.now();
    sweepThrottle().catch(() => {});
    a.run("DELETE FROM sessions WHERE expires_at < ?", [now]).catch(() => {});
  }, 3600000);
  sweep.unref();
  server.listen(PORT, () => console.log(`foodcost on :${PORT} (${kind}${kind === "sqlite" ? ", " + SQLITE_PATH : ""})`));
  const stop = () => server.close(async () => { try { await close(); } finally { process.exit(0); } });
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((e) => { console.error("Startup failed:", e.message); process.exit(1); });
