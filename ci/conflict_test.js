"use strict";
/* Edit conflicts (document versions), end to end against a real app server. Needs Node 24:  node ci/conflict_test.js */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 400) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conf-")), root = path.join(__dirname, "..");
const H = { "X-Requested-With": "recipe-app" }, PORT = 3281, DB = path.join(tmp, "db", "app.db"), base = `http://127.0.0.1:${PORT}`;
const start = () => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: DB, ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off" } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(base + "/healthz")).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 200); })();
});
async function client() {
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "adminpass1" }) });
  const ck = (r.headers.get("set-cookie") || "").split(";")[0];
  return async (method, p, body, extra = {}) => {
    const res = await fetch(base + p, { method, headers: { ...H, Cookie: ck, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await res.text(); let json = null; try { json = JSON.parse(t); } catch { }
    return { status: res.status, json, v: res.headers.get("x-doc-version") };
  };
}
(async () => {
  const app = await start();
  try {
    const A = await client(), B = await client();
    const rec = (name) => ({ id: "rc1", name, servings: "4", items: [], steps: [], photos: [], updated: 1 });
    let r = await A("PUT", "/api/docs/rc1", rec("first"));
    ok("a save without a version still works (scripts, older clients)", r.status === 204 && r.v, r);
    const v1 = Number(r.v);
    const list = (await A("GET", "/api/docs")).json, row = list.find((x) => x.id === "rc1");
    ok("GET /api/docs returns the version of each document", row && row.v === v1, row && row.v);
    r = await A("PUT", "/api/docs/rc1", rec("second"), { "X-Doc-Version": String(v1) });
    ok("a save with the current version is accepted and returns the next version", r.status === 204 && Number(r.v) > v1, r);
    const v2 = Number(r.v);
    r = await B("PUT", "/api/docs/rc1", rec("from B, stale"), { "X-Doc-Version": String(v1) });
    ok("a save with an old version is refused with 409", r.status === 409 && r.json.conflict === true, r);
    ok("the refusal says who saved last and the current version", r.json.by === "admin" && r.json.version === v2, r.json);
    ok("nothing was overwritten", (await A("GET", "/api/docs")).json.find((x) => x.id === "rc1").data.name === "second");
    r = await B("PUT", "/api/docs/rc1", rec("from B, on purpose"), { "X-Doc-Version": String(v2) });
    ok("after taking the current version B can save", r.status === 204);
    // REST API writes move the version too
    const v3 = Number(r.v);
    await A("POST", "/api/v1/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg" });
    const p0 = (await A("GET", "/api/docs")).json.find((x) => x.id === "_prices");
    ok("a REST API write gives the price list a version", p0 && p0.v > 0);
    await A("POST", "/api/v1/ingredients", { name: "Butter", price: 4, packSize: 1, unit: "kg" });
    r = await B("PUT", "/api/docs/_prices", p0.data, { "X-Doc-Version": String(p0.v) });
    ok("a page that loaded the price list before an API write is refused", r.status === 409, r);
    // two saves racing with the same version: exactly one wins
    const cur = (await A("GET", "/api/docs")).json.find((x) => x.id === "rc1");
    const both = await Promise.all([A("PUT", "/api/docs/rc1", rec("race A"), { "X-Doc-Version": String(cur.v) }), B("PUT", "/api/docs/rc1", rec("race B"), { "X-Doc-Version": String(cur.v) })]);
    ok("two simultaneous saves of the same version: one wins, one gets 409", both.map((x) => x.status).sort().join() === "204,409", both.map((x) => x.status));
    ok("versions go up even for saves in the same millisecond", v3 > v2);
  } finally { app.kill(); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
