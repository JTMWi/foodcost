"use strict";
/* Two-step sign-in end to end: setup, login with a code, replay refused, recovery codes, turn off, admin reset. Own server. */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
const TFA = require("../twofactor.js");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 500) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tfa-")), root = path.join(__dirname, "..");
const PORT = 3278, base = `http://127.0.0.1:${PORT}`, H = { "X-Requested-With": "recipe-app", "Content-Type": "application/json" };
const start = () => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: path.join(tmp, "app.db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off" } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(base + "/healthz")).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 150); })();
});
const call = async (m, p, b, ck) => { const r = await fetch(base + p, { method: m, headers: { ...H, ...(ck ? { Cookie: ck } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch { } return { s: r.status, j, ck: (r.headers.get("set-cookie") || "").split(";")[0] }; };
const login = (u, pw, code) => call("POST", "/api/login", { username: u, password: pw, ...(code ? { code } : {}) });
(async () => {
  const app = await start();
  try {
    let r = await login("admin", "adminpass1"); const ck = r.ck;
    ok("sign-in without two-step works as before", r.s === 200 && !r.j.needCode && ck, r);
    ok("me says twofa false", (await call("GET", "/api/me", undefined, ck)).j.twofa === false);
    r = await call("POST", "/api/me/2fa/start", { password: "nope" }, ck); ok("setup needs the right password", r.s === 400, r);
    r = await call("POST", "/api/me/2fa/start", { password: "adminpass1" }, ck);
    ok("setup returns a key and an otpauth link", r.s === 200 && /^otpauth:\/\/totp\//.test(r.j.uri) && r.j.secret.replace(/ /g, "").length === 32, r.j);
    const secret = r.j.secret.replace(/ /g, "");
    r = await call("POST", "/api/me/2fa/enable", { code: "000000" }, ck); ok("a wrong code does not turn it on", r.s === 400, r);
    ok("still not needed to sign in", !(await login("admin", "adminpass1")).j.needCode);
    const c1 = TFA.codeAt(secret, Date.now());
    r = await call("POST", "/api/me/2fa/enable", { code: c1 }, ck);
    ok("the right code turns it on and returns 10 recovery codes", r.s === 200 && r.j.recovery.length === 10 && /^[a-z0-9]{5}-[a-z0-9]{5}$/.test(r.j.recovery[0]), r);
    const rec = r.j.recovery;
    r = await login("admin", "adminpass1");
    ok("now a password alone only asks for the code, and gives no session", r.s === 200 && r.j.needCode === true && !r.ck, r);
    r = await login("admin", "wrong", "123456"); ok("a wrong password is still a 401", r.s === 401, r);
    r = await login("admin", "adminpass1", c1);
    ok("the code used to turn it on can't be used again (replay)", r.s === 401, r);
    // next step's code: use the following 30 s window (verify accepts one step ahead)
    const c2 = TFA.codeAt(secret, Date.now() + 30000);
    r = await login("admin", "adminpass1", c2);
    ok("the next code signs in", r.s === 200 && r.ck, r);
    const ck2 = r.ck;
    ok("and it works only once", (await login("admin", "adminpass1", c2)).s === 401);
    ok("me says twofa true", (await call("GET", "/api/me", undefined, ck2)).j.twofa === true);
    r = await login("admin", "adminpass1", rec[0].toUpperCase());
    ok("a recovery code signs in (any case)", r.s === 200 && r.ck, r);
    ok("and works only once", (await login("admin", "adminpass1", rec[0])).s === 401);
    r = await call("GET", "/api/me/2fa", undefined, ck2); ok("nine recovery codes left", r.j.enabled === true && r.j.recoveryLeft === 9, r.j);
    r = await call("POST", "/api/me/2fa/disable", { password: "adminpass1", code: "999999" }, ck2); ok("turning off needs a valid code", r.s === 400, r);
    // a second user: admin resets
    await call("POST", "/api/users", { name: "Sam", username: "sam", password: "sampass123", role: "manager" }, ck2);
    const sam = await login("sam", "sampass123");
    let s = await call("POST", "/api/me/2fa/start", { password: "sampass123" }, sam.ck);
    s = await call("POST", "/api/me/2fa/enable", { code: TFA.codeAt(s.j.secret.replace(/ /g, ""), Date.now()) }, sam.ck);
    ok("sam has two-step on", s.s === 200 && (await login("sam", "sampass123")).j.needCode === true);
    const users = (await call("GET", "/api/users", undefined, ck2)).j, samId = users.find((u) => u.username === "sam").id;
    ok("the user list shows who has it", users.find((u) => u.username === "sam").twofa === true);
    r = await call("POST", `/api/users/${samId}/2fa/reset`, undefined, sam.ck); ok("a manager can't reset it", r.s === 403, r);
    r = await call("POST", `/api/users/${samId}/2fa/reset`, undefined, ck2); ok("an admin can", r.s === 204, r);
    ok("sam signs in with the password again", (await login("sam", "sampass123")).s === 200 && !(await login("sam", "sampass123")).j.needCode);
    // off for admin using a recovery code
    r = await call("POST", "/api/me/2fa/disable", { password: "adminpass1", code: rec[1] }, ck2); ok("turning off with password and recovery code", r.s === 204, r);
    r = await login("admin", "adminpass1"); ok("signs in with the password alone again", r.s === 200 && !r.j.needCode, r);
    const h = JSON.stringify((await call("GET", "/api/history", undefined, ck2)).j);
    ok("the history notes it without secrets", h.includes("two-step sign-in") && !h.includes(secret));
    // the secret is sealed in the database
    await new Promise((res) => { app.once("exit", res); app.kill(); });
    const { DatabaseSync } = require("node:sqlite"), db = new DatabaseSync(path.join(tmp, "app.db"));
    const row = db.prepare("SELECT totp_secret, recovery FROM users WHERE username = 'admin'").get(); db.close();
    ok("nothing left in the database after turning off", row.totp_secret === null && row.recovery === null, row);
  } finally { try { app.kill(); } catch { } }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
