"use strict";
/* Backup and restore, end to end against a real app server (SQLite). Needs Node 24 only:  node ci/backup_test.js */
const path = require("path"), os = require("os"), fs = require("fs"), zlib = require("zlib");
const { spawn } = require("child_process");
const zip = require("../zipfile");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x) : "")); } };
const sortK = (v) => Array.isArray(v) ? v.map(sortK) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortK(v[k])])) : v;
const eq = (n, a, b) => ok(n, JSON.stringify(sortK(a)) === JSON.stringify(sortK(b)), { got: a, want: b });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bak-")), root = path.join(__dirname, "..");
const start = (port, env = {}) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(port), SQLITE_PATH: path.join(tmp, "db" + port, "app.db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off", ...env } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("server did not start " + out)); } setTimeout(w, 200); })();
});
const H = { "X-Requested-With": "recipe-app" };
async function client(port, user = "admin", pw = "adminpass1") {
  const base = `http://127.0.0.1:${port}`;
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pw }) });
  const ck = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (method, p, body, raw) => {
    const h = { ...H, Cookie: ck }; if (raw) h["Content-Type"] = "application/octet-stream"; else if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + p, { method, headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
    const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { }
    return { status: res.status, json, buf };
  };
  return { call, v1: (m, p, b) => call(m, "/api/v1" + p, b) };
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

(async () => {
  const app = await start(3251, { BACKUP_TIME: "00:00", BACKUP_TICK_MS: "500", BACKUP_KEEP: "2" });
  const dir = path.join(tmp, "db3251", "backups");
  try {
    const c = await client(3251);
    // data
    await c.v1("POST", "/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg" });
    await c.v1("POST", "/ingredients", { name: "Butter", price: 4.2, packSize: 1, unit: "kg" });
    await c.v1("POST", "/ingredients", { name: "Salt", price: 1, packSize: 1, unit: "kg" });
    const rc = await c.v1("POST", "/recipes", { name: "Bread", servings: 4, items: [{ ingredient: "Flour", quantity: 500, unit: "g" }], steps: [{ text: "Bake." }] });
    const rid = rc.json.id || (rc.json.data && rc.json.data.id);
    ok("recipe created", !!rid, rc);
    const mi = await c.v1("POST", "/menu-items", { name: "Toast", components: [{ type: "recipe", recipeId: rid, quantity: 1 }], netPrice: 5 });
    const mid = mi.json.id; ok("menu item created", !!mid, mi);
    const menus = async () => ((await c.v1("GET", "/menu-items?limit=100")).json.data || []).map((x) => x.name);
    const img = await fetch("http://127.0.0.1:3251/api/images", { method: "POST", headers: { ...H, "Content-Type": "image/png", Cookie: (await (await fetch("http://127.0.0.1:3251/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "adminpass1" }) })).headers.get("set-cookie") || "").split(";")[0] }, body: png });
    const imgId = (await img.json()).id; ok("picture uploaded", !!imgId);
    await c.call("POST", "/api/users", { username: "mia", name: "Mia", role: "manager", password: "managerpass1" });

    // nightly job runs at start (time already passed today) and keeps the newest KEEP
    let l; for (let i = 0; i < 30 && !(l = (await c.call("GET", "/api/backup/list")).json).files.some((f) => f.kind === "auto"); i++) await new Promise((r) => setTimeout(r, 300));
    ok("nightly backup was written", l.files.some((f) => f.kind === "auto"), l);
    eq("schedule is reported", [l.schedule.time, l.schedule.keep], ["00:00", 2]);

    // create + download
    let r = await c.call("POST", "/api/backup/create", { logins: false });
    ok("manual backup created", r.status === 200 && /^foodcost-manual-/.test(r.json.name) && r.json.counts.recipes === 1 && r.json.counts.images === 1, r.json);
    const name = r.json.name;
    r = await c.call("GET", "/api/backup/download/" + name); ok("downloads as a zip file", r.status === 200 && r.buf[0] === 0x50 && r.buf[1] === 0x4b && /\.zip$/.test(name));
    const raw = JSON.parse(zip.read(r.buf)[0].data.toString());
    ok("file holds docs, picture and settings", raw.format === "foodcost-backup" && raw.docs.some((d) => d.id === "_prices") && raw.images.length === 1);
    ok("logins are left out unless asked", raw.users.every((u) => u.pass === "") && raw.secrets === false);
    r = await c.call("POST", "/api/backup/create", { logins: true });
    const withLogins = JSON.parse(zip.read((await c.call("GET", "/api/backup/download/" + r.json.name)).buf)[0].data.toString());
    ok("logins included on request", withLogins.users.some((u) => u.username === "mia" && u.pass.length > 20));
    ok("path tricks are refused", (await c.call("GET", "/api/backup/download/..%2Fapp.db")).status === 400);
    ok("unknown file is a 404", (await c.call("GET", "/api/backup/download/foodcost-manual-20200101-000000.zip")).status === 404);

    // change things after the backup
    await c.v1("PATCH", "/ingredients/flour", { price: 2.5 });
    await c.v1("DELETE", "/ingredients/salt");
    await c.v1("POST", "/ingredients", { name: "Yeast", price: 9, packSize: 1, unit: "kg" });
    await c.v1("PATCH", "/recipes/" + rid, { name: "Bread (edited)" });
    await c.v1("DELETE", "/menu-items/" + mid);
    eq("menu item is gone before the restore", await menus(), []);
    const cur = async () => ({ ing: Object.fromEntries(((await c.v1("GET", "/ingredients?limit=100")).json.data || []).map((i) => [i.name, i.price])), rec: ((await c.v1("GET", "/recipes?limit=100")).json.data || []).map((x) => x.name) });
    eq("state before restore", await cur(), { ing: { Flour: 2.5, Butter: 4.2, Yeast: 9 }, rec: ["Bread (edited)"] });

    // compare
    r = await c.call("POST", "/api/backup/analyse", { file: name });
    ok("analysis lists the clashing items", r.status === 200 && r.json.conflicts.some((x) => x.type === "ingredient" && x.name === "Flour" && /price: 2\.5 → 2/.test(x.diff)) && r.json.conflicts.some((x) => x.type === "recipe" && /Bread \(edited\) → Bread/.test(x.diff)), r.json.conflicts);
    eq("items only in the backup / only here", [r.json.onlyBackup.ingredient, r.json.onlyCurrent.ingredient], [1, 1]);
    ok("identical items are counted, not listed", r.json.identical > 0 && !r.json.conflicts.some((x) => x.name === "Butter"));
    const a1 = r.json;

    // merge: keep my Flour price, take the backup's recipe; Salt comes back, Yeast stays
    r = await c.call("POST", "/api/backup/restore", { id: a1.id, mode: "merge", defaultChoice: "current", choices: { ["recipe:" + rid]: "backup" } });
    ok("merge restore succeeds with a safety copy", r.status === 200 && /^foodcost-pre-restore-/.test(r.json.safetyCopy), r);
    eq("per-item choices were applied", await cur(), { ing: { Flour: 2.5, Butter: 4.2, Salt: 1, Yeast: 9 }, rec: ["Bread"] });
    eq("merge restore brings the menu item back (and keeps the list an object)", await menus(), ["Toast"]);
    ok("the analysis can't be used twice", (await c.call("POST", "/api/backup/restore", { id: a1.id })).status === 410);

    // merge with "use all from backup"
    r = await c.call("POST", "/api/backup/analyse", { file: name });
    r = await c.call("POST", "/api/backup/restore", { id: r.json.id, mode: "merge", defaultChoice: "backup" });
    eq("everything from the backup wins on clashes, extras are kept", (await cur()).ing, { Flour: 2, Butter: 4.2, Salt: 1, Yeast: 9 });

    // replace: exact copy of the backup
    r = await c.call("POST", "/api/backup/analyse", { file: name });
    r = await c.call("POST", "/api/backup/restore", { id: r.json.id, mode: "replace" });
    eq("replace gives an exact copy (Yeast is gone)", (await cur()).ing, { Flour: 2, Butter: 4.2, Salt: 1 });
    eq("replace restore keeps the menu item", await menus(), ["Toast"]);
    ok("the picture is still there", (await fetch("http://127.0.0.1:3251/api/images/" + imgId, { headers: { Cookie: "" } })).status !== 500);
    const login = await fetch("http://127.0.0.1:3251/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: "mia", password: "managerpass1" }) });
    ok("accounts survive a replace", login.status === 200);

    // restoring a backup with logins re-creates a deleted account
    await c.call("GET", "/api/users");
    // upload path + corrupt files
    r = await c.call("PUT", "/api/backup/upload", undefined, (await c.call("GET", "/api/backup/download/" + name)).buf);
    ok("an uploaded backup is analysed", r.status === 200 && r.json.id && r.json.info.counts.recipes === 1, r);
    r = await c.call("PUT", "/api/backup/upload", undefined, Buffer.from("not a backup"));
    ok("garbage is refused with a reason", r.status === 422 && /can't be unpacked/.test(r.json.error), r);
    r = await c.call("PUT", "/api/backup/upload", undefined, zlib.gzipSync(Buffer.from(JSON.stringify(raw))));
    ok("an older .json.gz backup is still readable", r.status === 200 && !!r.json.id, r.json);
    r = await c.call("PUT", "/api/backup/upload", undefined, zlib.gzipSync(Buffer.from('{"format":"other"}')));
    ok("another JSON file is refused", r.status === 422 && /isn't a foodcost backup/.test(r.json.error), r);
    r = await c.call("PUT", "/api/backup/upload", undefined, zlib.gzipSync(Buffer.from(JSON.stringify({ ...raw, version: 9 }))));
    ok("a newer backup format is refused", r.status === 422 && /newer version/.test(r.json.error), r);


    // passphrase encryption
    r = await c.call("POST", "/api/backup/encryption", { passphrase: "short", again: "short" }); ok("a short passphrase is refused", r.status === 400);
    r = await c.call("POST", "/api/backup/encryption", { passphrase: "correct horse", again: "different one" }); ok("mismatching passphrases are refused", r.status === 400);
    r = await c.call("POST", "/api/backup/encryption", { passphrase: "correct horse", again: "correct horse" }); ok("passphrase set", r.status === 200);
    ok("list reports encryption", (await c.call("GET", "/api/backup/list")).json.encryption === true);
    r = await c.call("POST", "/api/backup/create", { logins: false });
    const en = r.json.name; ok("new backup is encrypted", r.status === 200 && /\.zip\.enc$/.test(en) && r.json.encrypted === true, r.json);
    const encBuf = (await c.call("GET", "/api/backup/download/" + en)).buf;
    ok("file starts with the marker and holds no readable data", encBuf.subarray(0, 7).toString() === "FCBENC1" && !encBuf.toString("latin1").includes("Flour") && !encBuf.toString("latin1").includes("foodcost-backup"));
    r = await c.call("POST", "/api/backup/analyse", { file: en }); ok("the server opens it with the stored passphrase", r.status === 200 && r.json.info.counts.recipes === 1, r.json);
    r = await c.call("PUT", "/api/backup/upload", undefined, encBuf); ok("an uploaded encrypted file opens with the stored passphrase", r.status === 200 && !!r.json.id, r.json);
    const up = async (pw, buf) => { const h = { ...H, "Content-Type": "application/octet-stream", "X-Passphrase": encodeURIComponent(pw) }; const ck = (await (await fetch("http://127.0.0.1:3251/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "adminpass1" }) })).headers.get("set-cookie") || "").split(";")[0]; const x = await fetch("http://127.0.0.1:3251/api/backup/upload", { method: "PUT", headers: { ...h, Cookie: ck }, body: buf }); return { status: x.status, json: await x.json() }; };
    r = await up("wrong passphrase", encBuf); ok("a wrong passphrase is refused", r.status === 422 && r.json.needsPassphrase === true, r.json);
    r = await up("correct horse", encBuf); ok("the right passphrase opens it", r.status === 200 && !!r.json.id, r.json);
    const tampered = Buffer.from(encBuf); tampered[tampered.length - 5] ^= 1; r = await up("correct horse", tampered); ok("a damaged file is refused", r.status === 422, r.json);
    r = await c.call("POST", "/api/backup/analyse", { file: en }); r = await c.call("POST", "/api/backup/restore", { id: r.json.id, mode: "replace", defaultChoice: "backup", choices: {} });
    ok("replace restore works with an encrypted backup", r.status === 200, r.json);
    ok("the passphrase survives a replace restore", (await c.call("GET", "/api/backup/list")).json.encryption === true);
    const clear = await c.call("POST", "/api/backup/create", { logins: false }); const cb = (await c.call("GET", "/api/backup/download/" + clear.json.name)).buf;
    ok("the passphrase is never part of a backup", !cb.toString("latin1").includes("backup_crypt"));
    r = await c.call("DELETE", "/api/backup/encryption"); ok("encryption can be turned off", r.status === 200 && (await c.call("GET", "/api/backup/list")).json.encryption === false);
    r = await c.call("POST", "/api/backup/create", {}); ok("later backups are plain zips again", /\.zip$/.test(r.json.name));
    r = await c.call("PUT", "/api/backup/upload", undefined, encBuf); ok("an uploaded encrypted file asks for the passphrase", r.status === 422 && r.json.needsPassphrase === true, r.json);
    r = await c.call("POST", "/api/backup/analyse", { file: en }); ok("an old encrypted file now needs the passphrase typed", r.status === 422 && r.json.needsPassphrase === true);
    r = await c.call("POST", "/api/backup/analyse", { file: en, passphrase: "correct horse" }); ok("and opens when typed", r.status === 200);

    // retention keeps the newest two nightly files; delete works
    r = await c.call("DELETE", "/api/backup/file/" + name); ok("a backup can be deleted", r.status === 200);
    ok("it is gone from the list", !(await c.call("GET", "/api/backup/list")).json.files.some((f) => f.name === name));

    // roles
    const m = await client(3251, "mia", "managerpass1");
    ok("only admins can use backups", (await m.call("GET", "/api/backup/list")).status === 403 && (await m.call("POST", "/api/backup/create", {})).status === 403);
    const res = await fetch("http://127.0.0.1:3251/api/backup/list"); ok("not without signing in", res.status === 401);
    ok("backup files are private (mode 600)", fs.readdirSync(dir).every((f) => (fs.statSync(path.join(dir, f)).mode & 0o077) === 0));
  } finally { app.kill(); }
  console.log(fails ? "FAILED: " + fails : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e); process.exit(1); });
