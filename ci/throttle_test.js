"use strict";
/* Login throttling survives a restart (it lives in the database) and is shared by every process on that database. */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 500) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "thr-")), root = path.join(__dirname, "..");
const mk = (PORT) => ({ PORT, base: `http://127.0.0.1:${PORT}` });
const start = ({ PORT, base }) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: path.join(tmp, "app.db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off" } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(base + "/healthz")).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 150); })();
});
const login = async (base, u, pw) => (await fetch(base + "/api/login", { method: "POST", headers: { "X-Requested-With": "recipe-app", "Content-Type": "application/json" }, body: JSON.stringify({ username: u, password: pw }) })).status;
const exit = (p) => new Promise((r) => { p.once("exit", r); p.kill(); });
(async () => {
  const A = mk(3276), B = mk(3277);
  let p = await start(A);
  const codes = []; for (let i = 0; i < 5; i++) codes.push(await login(A.base, "admin", "wrong" + i));
  ok("five wrong passwords are answered 401", codes.every((c) => c === 401), codes);
  ok("the sixth try is refused with 429, even with the right password", (await login(A.base, "admin", "adminpass1")) === 429);
  await exit(p);
  p = await start(A);
  ok("after a restart the block is still there", (await login(A.base, "admin", "adminpass1")) === 429);
  ok("another user name from the same address is not blocked by the first limit", (await login(A.base, "someone", "x")) === 401);
  const p2 = await start(B);
  ok("a second process on the same database sees it too", (await login(B.base, "admin", "adminpass1")) === 429);
  await exit(p2); await exit(p);
  // the window ends: expire the rows and the right password works again
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.join(tmp, "app.db")); db.exec("UPDATE throttle SET reset_at = 1"); db.close();
  p = await start(A);
  ok("when the window has passed the right password signs in", (await login(A.base, "admin", "adminpass1")) === 200);
  ok("and the stored keys are hashed (no user names or addresses in the table)", (() => { const d = new DatabaseSync(path.join(tmp, "app.db")); const rows = d.prepare("SELECT k FROM throttle").all(); d.close(); return rows.every((r) => /^[0-9a-f]{64}$/.test(r.k)); })());
  await exit(p);
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
