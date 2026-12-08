"use strict";
// Runs the browser/API suites (python, Playwright), each against its own app server with its own empty database
// and its own port, several at a time. A suite needs a fresh database and may run only once on it, so this is the
// one place that guarantees both.
//
//   node ci/run-ui-tests.js [--jobs 4] [--only inventory,bulk] [--skip a11y] [--db sqlite|postgres]
//
// PostgreSQL: set PG_ADMIN_URL (a user that may CREATE DATABASE, e.g. postgres://postgres:pw@localhost:5432/postgres);
// every suite then gets its own database, dropped afterwards. Logs: <tmp>/<suite>.log, printed for failures.
// Needs: pip install playwright openpyxl; node 24.
const { spawn, spawnSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net"), http = require("http");

const ROOT = path.join(__dirname, "..");
const USER = "admin", PASS = "adminpass1";
// name -> extra args after url, user, password. "ui_full" gets the price workbook, "backup" skips the stand-in
// WebDAV part only when the app cannot reach this machine (never here).
const SUITES = ["smoke", "groups", "api", "inventory", "nutrition", "import", "appearance", "backup", "history", "pricehist", "invoice", "bulk", "subrecipe", "phone", "allergen", "report", "twofa", "conflict", "a11y", "ui_full"];

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 ? argv[i + 1] : d; };
const jobs = Math.max(1, +opt("jobs", Math.min(4, os.cpus().length)) || 1);
const only = opt("only", "") ? opt("only").split(",") : null;
const skip = opt("skip", "") ? opt("skip").split(",") : [];
const dbKind = opt("db", process.env.PG_ADMIN_URL ? "postgres" : "sqlite");
const list = SUITES.filter((s) => (!only || only.includes(s)) && !skip.includes(s));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fcui-"));

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const healthy = (port) => new Promise((res) => { const q = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 1500 }, (r) => { r.resume(); res(r.statusCode === 200); }); q.on("error", () => res(false)); q.on("timeout", () => { q.destroy(); res(false); }); });
const run = (cmd, args, o) => new Promise((res) => {
  const out = fs.openSync(o.log, "a");
  const p = spawn(cmd, args, { cwd: ROOT, env: o.env, stdio: ["ignore", out, out] });
  const t = setTimeout(() => p.kill("SIGKILL"), o.timeout || 600000);
  p.on("exit", (code) => { clearTimeout(t); fs.closeSync(out); res(code); });
});

let workbook = null;
function makeWorkbook() {
  if (workbook) return workbook;
  workbook = path.join(tmp, "prices.xlsx");
  const py = `from openpyxl import Workbook
wb = Workbook(); ws = wb.active
ws.append(["Name","Price","Unit","Case Qty","Vendor","Category","SKU"])
for r in [("Apple vinegar",4,9,750,"Metro","Pantry","AV1"),("Cream",3,10,1,"Aldi","Dairy","CR2"),("Sugar",2,11,1000,"Metro","Dry","SG3"),("Rice",5,12,5,"Aldi","Dry","RC4"),("Eggs",3,13,12,"Metro","Dairy","EG5")]: ws.append(list(r))
wb.save(${JSON.stringify(workbook)})`;
  const r = spawnSync("python3", ["-c", py]);
  if (r.status !== 0) { console.error("cannot write the price workbook (pip install openpyxl)"); process.exit(2); }
  return workbook;
}

async function pgAdmin(sql) {
  const { Client } = require("pg");
  const c = new Client({ connectionString: process.env.PG_ADMIN_URL });
  await c.connect(); try { await c.query(sql); } finally { await c.end(); }
}

async function one(name) {
  const t0 = Date.now(), log = path.join(tmp, name + ".log");
  const port = await freePort(), dir = path.join(tmp, name); fs.mkdirSync(dir);
  const env = { ...process.env, PORT: String(port), ADMIN_USER: USER, ADMIN_PASSWORD: PASS, BACKUP_TIME: "off", BACKUP_DIR: path.join(dir, "backups"), COOKIE_SECURE: "false" };
  let dbName = null;
  if (dbKind === "postgres") {
    dbName = ("fcui_" + name + "_" + process.pid).toLowerCase();
    await pgAdmin(`DROP DATABASE IF EXISTS ${dbName}`); await pgAdmin(`CREATE DATABASE ${dbName}`);
    const u = new URL(process.env.PG_ADMIN_URL); u.pathname = "/" + dbName; env.DATABASE_URL = u.toString();
    env.SQLITE_PATH = path.join(dir, "unused.db"); // only its folder matters here: the data folder (.secret key, OCR, backups) lives next to it
  } else { env.SQLITE_PATH = path.join(dir, "t.db"); delete env.DATABASE_URL; }
  const srv = spawn(process.execPath, ["server.js"], { cwd: ROOT, env, stdio: ["ignore", fs.openSync(path.join(dir, "server.log"), "a"), fs.openSync(path.join(dir, "server.log"), "a")] });
  let code = 1, why = "";
  try {
    let up = false; for (let i = 0; i < 60 && !up; i++) { up = await healthy(port); if (!up) await sleep(500); }
    if (!up) { why = "server did not start"; }
    else {
      const args = ["ci/" + name + ".py", `http://127.0.0.1:${port}`, USER, PASS];
      if (name === "ui_full") args.push(makeWorkbook());
      code = await run("python3", args, { env, log });
    }
  } finally {
    srv.kill("SIGKILL");
    if (dbName) { try { await sleep(300); await pgAdmin(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); } catch (e) { } }
  }
  const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  const bad = text.split("\n").filter((l) => /^FAIL(?!URES)|FAILURES: [1-9]|Traceback/.test(l));
  const ok = code === 0 && !bad.length && !why;
  return { name, ok, secs: ((Date.now() - t0) / 1000).toFixed(0), bad, why, log, server: path.join(dir, "server.log") };
}

(async () => {
  console.log(`${list.length} suites, ${jobs} at a time, ${dbKind}, logs in ${tmp}`);
  const queue = list.slice(), results = [];
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (queue.length) {
      const n = queue.shift();
      let r; try { r = await one(n); } catch (e) { r = { name: n, ok: false, secs: "0", bad: [], why: String(e && e.message || e) }; }
      results.push(r);
      console.log(`${r.ok ? "ok    " : "FAILED"} ${r.name} (${r.secs}s)${r.why ? " " + r.why : ""}`);
      if (!r.ok) {
        r.bad.slice(0, 8).forEach((l) => console.log("   " + l.slice(0, 200)));
        if (r.log && fs.existsSync(r.log)) console.log("   last lines:\n" + fs.readFileSync(r.log, "utf8").split("\n").slice(-12).map((l) => "     " + l.slice(0, 200)).join("\n"));
        if (r.server && fs.existsSync(r.server)) console.log("   server log tail:\n" + fs.readFileSync(r.server, "utf8").split("\n").slice(-6).map((l) => "     " + l.slice(0, 200)).join("\n"));
      }
    }
  }));
  const failed = results.filter((r) => !r.ok).map((r) => r.name);
  console.log(failed.length ? "Failed: " + failed.join(", ") : "All UI suites passed");
  if (!failed.length && !process.env.KEEP_LOGS) fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
})();
