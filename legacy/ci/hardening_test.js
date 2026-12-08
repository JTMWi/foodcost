"use strict";
/* Findings of the code review: the transaction gate (SQLite), the client address behind a proxy, malformed URLs and
   throttled password checks for a signed-in user. Starts its own server. */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 500) : "")); } };
const root = path.join(__dirname, ".."), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hard-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gateTests() {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const raw = { all: async (s, p = []) => db.prepare(s).all(...p), get: async (s, p = []) => db.prepare(s).get(...p) || null, run: async (s, p = []) => { db.prepare(s).run(...p); }, exec: async (s) => { db.exec(s); } };
  const a = require("../txgate")(raw, "BEGIN", "COMMIT", "ROLLBACK");
  await a.exec("CREATE TABLE t (v TEXT)");
  // a rolled-back transaction must not take an outside write with it
  const tx = a.tx(async (t) => { await t.run("INSERT INTO t VALUES ('in-tx')"); await sleep(150); throw new Error("boom"); });
  await sleep(30);
  const outside = a.run("INSERT INTO t VALUES ('outside')");
  let err = null; try { await tx; } catch (e) { err = e; }
  await outside;
  const rows = (await a.all("SELECT v FROM t")).map((r) => r.v);
  ok("a failed transaction is rolled back", err && err.message === "boom" && !rows.includes("in-tx"), rows);
  ok("a write made by someone else meanwhile waits and survives the rollback", rows.includes("outside"), rows);
  // two transactions at once: the second waits instead of failing with "cannot start a transaction within a transaction"
  const order = [];
  const t1 = a.tx(async (t) => { order.push("1a"); await sleep(80); await t.run("INSERT INTO t VALUES ('t1')"); order.push("1b"); });
  const t2 = a.tx(async (t) => { order.push("2a"); await t.run("INSERT INTO t VALUES ('t2')"); order.push("2b"); });
  await Promise.all([t1, t2]);
  ok("transactions run one after the other", order.join() === "1a,1b,2a,2b", order);
  // statements made from inside the transaction (not through t) are part of it
  await a.tx(async () => { await a.run("INSERT INTO t VALUES ('inner')"); });
  ok("a statement awaited inside the transaction is not blocked by it", (await a.all("SELECT v FROM t")).some((r) => r.v === "inner"));
  db.close();
}

const start = (PORT, env) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: path.join(tmp, "app" + PORT + ".db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 200); })();
});
const H = { "X-Requested-With": "recipe-app", "Content-Type": "application/json" };

(async () => {
  await gateTests();
  const PORT = 3279, base = `http://127.0.0.1:${PORT}`;
  const p = await start(PORT, { TRUST_PROXY: "true" });
  const login = async (xff, user, pw) => (await fetch(base + "/api/login", { method: "POST", headers: { ...H, "X-Forwarded-For": xff }, body: JSON.stringify({ username: user, password: pw }) })).status;
  // behind one proxy the proxy appends the address it saw; a client that invents the first entry must not get a fresh allowance
  const codes = []; for (let i = 0; i < 6; i++) codes.push(await login(`10.9.9.${i}, 203.0.113.7`, "admin", "wrong" + i));
  ok("made-up X-Forwarded-For entries do not reset the limit (6th try refused)", codes.slice(0, 5).every((c) => c === 401) && codes[5] === 429, codes);
  ok("a different real client address (as the proxy saw it) is not blocked", (await login("1.1.1.1, 203.0.113.99", "admin", "adminpass1")) === 200);
  // signed in as admin (from that last login), try the password endpoint
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "X-Forwarded-For": "2.2.2.2" }, body: JSON.stringify({ username: "admin", password: "adminpass1" }) });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  const auth = { ...H, Cookie: cookie, "X-Forwarded-For": "2.2.2.2" };
  const bad = await fetch(base + "/api/docs/%E0%A4%A", { headers: auth });
  ok("a malformed % in a URL is a 400, not a server error", bad.status === 400, bad.status);
  const sc = []; for (let i = 0; i < 11; i++) sc.push((await fetch(base + "/api/me/password", { method: "POST", headers: auth, body: JSON.stringify({ current: "nope" + i, next: "newpassword1" }) })).status);
  ok("guessing the current password is limited to 10 tries", sc.slice(0, 10).every((c) => c === 400) && sc[10] === 429, sc);
  const right = await fetch(base + "/api/me/password", { method: "POST", headers: auth, body: JSON.stringify({ current: "adminpass1", next: "newpassword1" }) });
  ok("and the right password is refused while blocked", right.status === 429, right.status);
  p.kill();
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
