"use strict";
/* Change log and undo, end to end against a real app server (SQLite). Needs Node 24 only:  node ci/history_test.js */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
const { createHistory } = require("../history");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 600) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hist-")), root = path.join(__dirname, "..");
const H = { "X-Requested-With": "recipe-app" }, PORT = 3271, DB = path.join(tmp, "db", "app.db");
const start = () => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: DB, ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off" } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 200); })();
});
async function client(user = "admin", pw = "adminpass1") {
  const base = `http://127.0.0.1:${PORT}`;
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pw }) });
  const ck = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (method, p, body, extra = {}) => {
    const res = await fetch(base + p, { method, headers: { ...H, Cookie: ck, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { }
    return { status: res.status, json, text: buf.toString() };
  };
  return { call, v1: (m, p, b) => call(m, "/api/v1" + p, b) };
}
const hist = async (c, q = "") => (await c.call("GET", "/api/history" + q)).json;
const flat = (h) => h.batches.flatMap((b) => b.entries.map((e) => ({ ...e, batch: b.batch, user: b.user, src: b.src })));

(async () => {
  // speed of the comparison itself: one changed ingredient among 2,000
  {
    const book = {}; for (let i = 0; i < 2000; i++) book["ingredient " + i] = { n: "Ingredient " + i, price: i / 10, pq: 1, pu: "kg", cat: "dry", vendor: "V" + (i % 9), sku: "S" + i, gp: "" };
    const o = { book, groups: {}, updated: 1 }, n = JSON.parse(JSON.stringify(o)); n.book["ingredient 77"].price = 99; n.updated = 2;
    const h = createHistory({ a: null }); const t0 = process.hrtime.bigint(); let d; for (let i = 0; i < 20; i++) d = h.diffDoc("_prices", o, n); const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 20;
    ok("comparing 2,000 ingredients finds exactly the changed one", d.length === 1 && d[0].k === "ingredient 77", d);
    ok(`the comparison takes under 20 ms (${ms.toFixed(1)} ms)`, ms < 20, ms);
  }
  const app = await start();
  try {
    const c = await client();
    // --- the REST API path
    await c.v1("POST", "/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg" });
    await c.v1("POST", "/ingredients", { name: "Butter", price: 4, packSize: 1, unit: "kg" });
    await c.v1("POST", "/ingredients", { name: "=Evil", price: 1, packSize: 1, unit: "kg" });
    let h = await hist(c), f = flat(h);
    ok("adding ingredients is logged", f.filter((e) => e.op === "add" && e.kind === "ingredient").length === 3 && f.some((e) => e.summary === "Added ingredient “Butter”"), f);
    ok("who and where are recorded", f.every((e) => e.user === "admin" && e.src === "ui"));
    await c.v1("PATCH", "/ingredients/butter", { price: 4.6 });
    h = await hist(c); f = flat(h);
    const edit = f.find((e) => e.op === "edit" && e.label === "Butter");
    ok("a price edit has a readable summary", edit && /price 4 → 4\.6/.test(edit.summary), edit);
    // --- the page's path (whole document)
    const docs = (await c.call("GET", "/api/docs")).json, prices = docs.find((d) => d.id === "_prices").data;
    const before = JSON.parse(JSON.stringify(prices));
    const next = JSON.parse(JSON.stringify(prices)); delete next.book.flour; delete next.book["=evil"]; next.book.butter.price = 5; next.updated = Date.now();
    await c.call("PUT", "/api/docs/_prices", next);
    h = await hist(c); const b0 = h.batches[0];
    ok("one save with three changes is one batch", b0.count === 3 && b0.entries.filter((e) => e.op === "delete").length === 2, b0);
    ok("unchanged ingredients are not logged", !b0.entries.some((e) => e.label === "Flour" && e.op === "edit"));
    // undo the whole batch
    let r = await c.call("POST", "/api/history/undo", { batch: b0.batch });
    ok("undo of a bulk delete works", r.status === 200 && r.json.count === 3, r);
    const after = (await c.call("GET", "/api/docs")).json.find((d) => d.id === "_prices").data;
    const strip = (d) => JSON.stringify(Object.fromEntries(Object.entries(d.book).sort()));
    ok("the price list is exactly as before", strip(after) === strip(before), { a: strip(after), b: strip(before) });
    h = await hist(c); f = flat(h);
    ok("the undo is itself logged and the originals are marked", h.batches[0].src === "undo" && h.batches[1].undone === true, h.batches.slice(0, 2));
    r = await c.call("POST", "/api/history/undo", { batch: b0.batch }); ok("undoing twice is refused", r.status === 409 && /already undone/.test(r.json.error), r.json);
    r = await c.call("POST", "/api/history/undo", { batch: h.batches[0].batch });
    ok("an undo can be undone (redo)", r.status === 200, r.json);
    const redo = (await c.call("GET", "/api/docs")).json.find((d) => d.id === "_prices").data;
    ok("redo applied the deletion again", !redo.book.flour && redo.book.butter.price === 5);
    h = await hist(c); ok("after a redo the original is live again and the first undo is spent", h.batches[2].undone === false && h.batches[1].undone === true && h.batches[0].undone === false, h.batches.slice(0, 3).map((b) => b.undone));
    await c.call("POST", "/api/history/undo", { batch: h.batches[0].batch });   // back to the original state

    // --- a later change blocks an undo
    await c.v1("PATCH", "/ingredients/flour", { price: 3 });
    const e1 = flat(await hist(c)).find((e) => e.label === "Flour" && /price 2 → 3/.test(e.summary)); const b1 = (await hist(c)).batches[0].batch;
    await c.v1("PATCH", "/ingredients/flour", { price: 3.5 });
    const b2 = (await hist(c)).batches[0].batch;
    r = await c.call("POST", "/api/history/undo", { batch: b1 });
    ok("undo is refused when the item changed again", r.status === 409 && /changed again/.test(r.json.error) && r.json.conflicts.length === 1, r.json);
    ok("nothing was changed by the refused undo", (await c.v1("GET", "/ingredients/flour")).json.price === 3.5);
    r = await c.call("POST", "/api/history/undo", { batch: b2 }); ok("the newest change can be undone", r.status === 200 && (await c.v1("GET", "/ingredients/flour")).json.price === 3);
    r = await c.call("POST", "/api/history/undo", { batch: b1 }); ok("and then the older one", r.status === 200 && (await c.v1("GET", "/ingredients/flour")).json.price === 2);

    // --- recipes: create, edit, delete, restore
    const rc = await c.v1("POST", "/recipes", { name: "Bread", servings: 4, items: [{ ingredient: "Flour", quantity: 500, unit: "g" }], steps: [{ text: "Bake." }] });
    const rid = rc.json.id; ok("recipe created", !!rid, rc);
    await c.v1("PATCH", "/recipes/" + rid, { servings: 6 });
    h = await hist(c, "?type=recipe"); f = flat(h);
    ok("recipe add and edit are logged", f.some((e) => e.op === "add" && e.label === "Bread") && f.some((e) => /servings 4 → 6/.test(e.summary)), f);
    const full = JSON.stringify((await c.v1("GET", "/recipes/" + rid)).json);
    await c.v1("DELETE", "/recipes/" + rid);
    h = await hist(c, "?type=delete"); ok("a delete is logged and filterable", h.batches.length >= 1 && flat(h).every((e) => e.op === "delete") && flat(h).some((e) => e.label === "Bread"), h);
    r = await c.call("POST", "/api/history/undo", { batch: h.batches[0].batch }); ok("a deleted recipe can be restored", r.status === 200, r.json);
    ok("it is identical to what it was", JSON.stringify((await c.v1("GET", "/recipes/" + rid)).json) === full);

    // --- rename touches prices, recipe lines and stock in one batch
    await c.v1("PATCH", "/ingredients/flour", { name: "Plain flour" });
    h = await hist(c); const rb = h.batches[0];
    ok("a rename is one batch covering the recipe lines too", rb.count >= 3 && rb.entries.some((e) => e.kind === "recipe"), rb);
    r = await c.call("POST", "/api/history/undo", { batch: rb.batch }); ok("undoing a rename", r.status === 200, r.json);
    const rcp = (await c.v1("GET", "/recipes/" + rid)).json;
    ok("the old name is back everywhere", (await c.v1("GET", "/ingredients/flour")).status === 200 && JSON.stringify(rcp).includes("Flour") && !JSON.stringify(rcp).includes("Plain"), rcp);

    // --- filters
    h = await hist(c, "?q=butt"); ok("search by name", h.batches.length > 0 && flat(h).every((e) => /butter/i.test(e.label)), flat(h).map((e) => e.label));
    h = await hist(c, "?user=nobody"); ok("filter by person", h.batches.length === 0);
    h = await hist(c, "?type=price"); ok("filter by type (ingredients)", h.batches.length > 0 && flat(h).every((e) => e.kind === "ingredient"));
    ok("the list of people is returned", (await hist(c)).users.includes("admin"));
    // paging
    for (let i = 0; i < 45; i++) await c.v1("PATCH", "/ingredients/butter", { price: 10 + i });
    h = await hist(c); ok("the list pages", h.batches.length === 40 && h.next, h.batches.length);
    const more = await hist(c, "?before=" + h.next); ok("the next page continues", more.batches.length > 0 && more.batches[0].batch !== h.batches[0].batch);

    // --- CSV
    r = await c.call("GET", "/api/history/export.csv"); ok("CSV export", r.status === 200 && /^time,user,source,kind,action,item,summary,undone/.test(r.text) && r.text.split("\n").length > 50, r.text.slice(0, 200));
    ok("CSV cells that start with = are neutralised", r.text.includes("'=Evil") && !/(^|,)=Evil/m.test(r.text));

    // --- roles and token source
    await c.call("POST", "/api/users", { username: "mia", name: "Mia", role: "manager", password: "managerpass1" });
    await c.call("POST", "/api/users", { username: "cora", name: "Cora", role: "cook", password: "cookpass12" });
    await c.call("POST", "/api/users", { username: "vic", name: "Vic", role: "viewer", password: "viewerpass1" });
    const mia = await client("mia", "managerpass1"), cora = await client("cora", "cookpass12"), vic = await client("vic", "viewerpass1");
    ok("managers can see the history", (await mia.call("GET", "/api/history")).status === 200);
    ok("cooks and viewers cannot", (await cora.call("GET", "/api/history")).status === 403 && (await vic.call("GET", "/api/history")).status === 403);
    ok("viewers cannot undo", (await vic.call("POST", "/api/history/undo", { batch: h.batches[0].batch })).status === 403);
    ok("only admins change the settings", (await mia.call("PUT", "/api/history/settings", { days: 30, cooks: true })).status === 403 && (await mia.call("GET", "/api/history/settings")).json.days === 180);
    r = await cora.call("GET", "/api/history/mine"); ok("cooks' own list is off by default", r.status === 403);
    await cora.call("PUT", "/api/docs/" + rid, { ...(await cora.call("GET", "/api/docs")).json.find((d) => d.id === rid).data, servings: 9 });
    ok("a cook's recipe edit is logged under the cook", flat(await hist(c, "?user=cora")).some((e) => e.kind === "recipe"));
    r = await c.call("PUT", "/api/history/settings", { days: 180, cooks: true }); ok("an admin can allow cooks", r.status === 200 && r.json.cooks === true);
    r = await cora.call("GET", "/api/history/mine"); ok("then a cook sees only their own recipe edits", r.status === 200 && r.json.entries.length === 1 && /servings/.test(r.json.entries[0].summary) && !("user" in r.json.entries[0]), r.json);
    const tk = (await c.call("POST", "/api/tokens", { name: "t", scope: "write" })).json.token;
    const tr = await fetch(`http://127.0.0.1:${PORT}/api/v1/ingredients/butter`, { method: "PATCH", headers: { Authorization: "Bearer " + tk, "Content-Type": "application/json" }, body: JSON.stringify({ price: 99 }) });
    ok("API token write", tr.status === 200); h = await hist(c); ok("is logged with source api", h.batches[0].src === "api" && h.batches[0].user === "admin", h.batches[0]);
    r = await mia.call("POST", "/api/history/undo", { batch: h.batches[0].batch }); ok("a manager can undo", r.status === 200);
    // a cook's recipe change can be undone by staff, but a cook cannot undo (no access)
    // --- inventory setup is logged, stock counts are not
    const before2 = (await hist(c)).batches.length;
    await c.v1("POST", "/inventory/stations", { name: "Grill" });
    h = await hist(c); ok("inventory setup changes are logged", flat(h).some((e) => e.kind === "inventory" && /stations/.test(e.summary)), h.batches[0]);
    const nSt = () => c.v1("GET", "/inventory/stations").then((x) => JSON.stringify(x.json).includes("Grill"));
    ok("the station exists", await nSt());
    r = await c.call("POST", "/api/history/undo", { batch: h.batches[0].batch }); ok("and undone", r.status === 200 && !(await nSt()), r.json);

    // --- retention
    app.kill(); await new Promise((q) => setTimeout(q, 500));
    const db = new DatabaseSync(DB); db.exec("UPDATE changes SET at = at - 200*86400000 WHERE rowid IN (SELECT rowid FROM changes ORDER BY ord LIMIT 5)"); db.close();
    const app2 = await start(); const c2 = await client();
    await new Promise((q) => setTimeout(q, 4500));
    const db2 = new DatabaseSync(DB); const old = db2.prepare("SELECT COUNT(*) n FROM changes WHERE at < ?").get(Date.now() - 180 * 86400000).n; db2.close();
    ok("entries older than 180 days are removed (default)", old === 0, old);
    r = await c2.call("PUT", "/api/history/settings", { days: -1, cooks: false }); ok("a bad retention is refused", r.status === 400);
    r = await c2.call("PUT", "/api/history/settings", { days: 0, cooks: true }); ok("retention can be set to forever", r.status === 200 && r.json.days === 0);
    app2.kill();
  } catch (e) { fails++; console.log("FAIL exception", e); }
  // settings and user changes leave a trail
  let app3 = null;
  try {
    app3 = await start();
    const c3 = await client();
    await c3.call("POST", "/api/users", { username: "auditee", name: "Au", role: "cook", password: "audit-pass-1" });
    const us = (await c3.call("GET", "/api/users")).json, au = us.find((u) => u.username === "auditee");
    await c3.call("PATCH", "/api/users/" + au.id, { role: "viewer" });
    await c3.call("PATCH", "/api/users/" + au.id, { password: "audit-pass-2" });
    await c3.call("PUT", "/api/v1/invoices/settings", { ocr: false, ai: { provider: "anthropic", key: "sk-test-secret-123" } });
    await c3.call("DELETE", "/api/users/" + au.id);
    const all = flat(await hist(c3, "?type=all")).map((e) => e.summary || e.label);
    ok("adding a user is logged", all.some((t) => /User auditee added as cook/.test(t)), all.slice(0, 8));
    ok("a role change is logged", all.some((t) => /User auditee: role cook .* viewer/.test(t)));
    ok("a password reset is logged without the password", all.some((t) => /User auditee: password reset/.test(t)) && !all.some((t) => /audit-pass/.test(t)));
    ok("changing the invoice AI key is logged without the key", all.some((t) => /Invoice readers: .*AI reader key saved \(anthropic\)/.test(t)) && !all.some((t) => /sk-test-secret/.test(t)));
    ok("deleting a user is logged", all.some((t) => /User auditee deleted/.test(t)));
  } catch (e) { fails++; console.log("FAIL audit exception", e); }
  try { app3 && app3.kill(); } catch { }
  try { app.kill(); } catch { }
  console.log(fails ? "FAILURES: " + fails : "ALL PASSED"); process.exit(fails ? 1 : 0);
})();
