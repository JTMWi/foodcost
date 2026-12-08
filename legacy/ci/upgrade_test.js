"use strict";
/* Upgrade test: a database written by an OLD version of the app (taken from git history) must open in the current one with
   every account, price, recipe and vendor intact, the new tables and columns added, new features working on it, and an old
   backup file still readable. Needs the git history (CI checks out with fetch-depth 0); without it the test is skipped.
   Usage: node ci/upgrade_test.js [rev ...] */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn, spawnSync } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 500) : "")); } };
const root = path.join(__dirname, ".."), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "upg-"));
const git = (...a) => spawnSync("git", a, { cwd: root, encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const H = { "X-Requested-With": "recipe-app", "Content-Type": "application/json" };

if (git("rev-parse", "--git-dir").status !== 0 || git("rev-list", "--count", "HEAD").stdout.trim() < 30) { console.log("SKIP no git history here (CI fetches it)"); process.exit(0); }
// the first commit, one with photos and steps, one before the change log, one before backups
const subj = (s) => git("log", "--format=%H", "--grep", s, "-n", "1").stdout.trim();
const revs = process.argv.length > 2 ? process.argv.slice(2) : [
  git("log", "--diff-filter=A", "--format=%H", "--", "server.js").stdout.trim().split("\n").pop(),   // the commit that added the app (a repository can have older root commits, such as one with only a LICENSE)
  subj("Recipe photos and numbered method steps"),
  subj("Change log and undo") + "^",
  subj("Backup and restore: nightly and manual") + "^",
  subj("Backups as zip files") + "^",   // its backups are .json.gz files
  subj("Public REST API"),
];

const start = (dir, port, db) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: dir, env: { ...process.env, PORT: String(port), SQLITE_PATH: db, ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off", COOKIE_SECURE: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  p.out = () => out;
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 20000) { p.kill(); return reject(new Error("no start " + out.slice(-600))); } setTimeout(w, 200); })();
});
const stop = (p) => new Promise((r) => { p.once("exit", r); p.kill("SIGTERM"); setTimeout(() => p.kill("SIGKILL"), 4000); });
const client = async (port, user, pw) => {
  const base = `http://127.0.0.1:${port}`;
  const r = await fetch(base + "/api/login", { method: "POST", headers: H, body: JSON.stringify({ username: user, password: pw }) });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (m, p, body) => { const x = await fetch(base + p, { method: m, headers: { ...H, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) }); let j = null; const t = await x.text(); try { j = JSON.parse(t); } catch { } return { status: x.status, json: j }; };
  return { status: r.status, call };
};

(async () => {
  let n = 0;
  for (const rev of revs) {
    const short = rev.replace(/\^$/, "").slice(0, 7) + (rev.endsWith("^") ? "^" : ""), label = (git("log", "--format=%s", "-n", "1", rev).stdout.trim() || short).slice(0, 60);
    console.log(`\n== from ${short}: ${label}`);
    const dir = path.join(tmp, "old" + n), db = path.join(tmp, "db" + n, "app.db"); fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.dirname(db), { recursive: true });
    const ar = spawnSync("sh", ["-c", `git archive ${rev} | tar -x -C ${dir}`], { cwd: root });
    if (ar.status !== 0) { ok("could check out " + short, false, String(ar.stderr)); n++; continue; }
    // old versions need the same npm packages (pg): reuse the ones installed in the repository
    try { fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir"); } catch { }
    const port = 3290 + n; n++;
    // 1. the old version writes the data
    let p = await start(dir, port, db);
    let c = await client(port, "admin", "adminpass1"); ok("old version: admin signs in", c.status === 200);
    await c.call("PUT", "/api/docs/_prices", { book: { flour: { n: "Flour", price: "1.2", pq: "1", pu: "kg", cat: "Dry", vendor: "Metro", sku: "F1" }, butter: { n: "Butter", price: "2.5", pq: "250", pu: "g", cat: "Dairy", vendor: "Aldi", sku: "" } }, groups: {}, updated: Date.now() });
    await c.call("PUT", "/api/docs/_vendors", { list: { metro: { n: "Metro" }, aldi: { n: "Aldi" } }, updated: Date.now() });
    const put = await c.call("PUT", "/api/docs/r1", { id: "r1", name: "Upgrade cake", servings: "4", items: [{ n: "Flour", q: "500", u: "g", price: "1.2", pq: "1", pu: "kg" }, { n: "Butter", q: "100", u: "g", price: "2.5", pq: "250", pu: "g" }], updated: Date.now() });
    ok("old version: a recipe is saved", put.status === 204, put.status);
    await c.call("POST", "/api/users", { username: "upcook", name: "Up Cook", role: "cook", password: "cookpass12" });
    const bk = await c.call("POST", "/api/backup/create", {}); const oldBackup = bk.status === 200 && bk.json && bk.json.name;
    await stop(p);
    // 2. the current version opens the same database
    p = await start(root, port, db);
    ok("current version starts on it", true);
    c = await client(port, "admin", "adminpass1"); ok("the admin signs in with the old password", c.status === 200);
    const ck = await client(port, "upcook", "cookpass12"); ok("the cook signs in with the old password", ck.status === 200);
    const docs = (await c.call("GET", "/api/docs")).json || [];
    const prices = (docs.find((d) => d.id === "_prices") || {}).data, rec = (docs.find((d) => d.id === "r1") || {}).data;
    ok("prices are intact", prices && prices.book.flour && prices.book.flour.price === "1.2" && prices.book.butter.pq === "250" && prices.book.flour.vendor === "Metro", prices && prices.book);
    ok("the recipe is intact", rec && rec.name === "Upgrade cake" && rec.items.length === 2, rec);
    ok("the vendors are intact", ((docs.find((d) => d.id === "_vendors") || {}).data || {}).list && docs.find((d) => d.id === "_vendors").data.list.metro.n === "Metro");
    const ing = await c.call("GET", "/api/v1/ingredients/flour"); ok("the REST API reads the old price", ing.status === 200 && ing.json.price === 1.2, ing.json);
    const cost = await c.call("GET", "/api/v1/recipes/r1/cost"); ok("the recipe costs the same as before (1.6 in total, 0.4 per serving)", cost.status === 200 && cost.json.totalCost === 1.6 && cost.json.costPerServing === 0.4, cost.json);
    ok("two-step sign-in columns exist (off for everyone)", (await c.call("GET", "/api/me/2fa")).json.enabled === false);
    const ckdocs = (await ck.call("GET", "/api/docs")).json || [];
    ok("a cook still gets no prices", (ckdocs.find((d) => d.id === "_prices") || { data: { book: { flour: {} } } }).data.book.flour.price === "");
    // new features work on the old data
    const patch = await c.call("PATCH", "/api/docs/_prices", { set: { flour: { was: prices.book.flour, now: { ...prices.book.flour, price: "1.5" } } } });
    ok("a price change is saved with the patch API", patch.status === 200, patch);
    const hs = await c.call("GET", "/api/history"); ok("the change log records it", hs.status === 200 && JSON.stringify(hs.json).includes("Flour"), hs.status);
    const cost2 = await c.call("GET", "/api/v1/recipes/r1/cost"); ok("and the recipe cost follows (0.75 flour + 1.00 butter = 1.75)", cost2.json.totalCost === 1.75, cost2.json);
    const nb = await c.call("POST", "/api/backup/create", {}); ok("a new backup can be made", nb.status === 200 && /\.zip$/.test(nb.json.name || ""), nb.json);
    if (oldBackup) {
      const an = await c.call("POST", "/api/backup/analyse", { file: oldBackup });
      ok("the backup the old version made can still be opened (" + oldBackup.split(".").slice(-2).join(".") + ")", an.status === 200 && an.json.id, an.json);
    }
    // 3. a second start changes nothing
    await stop(p); p = await start(root, port, db);
    c = await client(port, "admin", "adminpass1");
    const again = (await c.call("GET", "/api/docs")).json.find((d) => d.id === "r1");
    ok("a second start keeps everything", c.status === 200 && again && again.data.name === "Upgrade cake");
    await stop(p);
  }
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
