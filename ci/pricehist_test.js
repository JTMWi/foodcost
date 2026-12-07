"use strict";
/* Price history, price changes, alerts and cost trends against a real app server (SQLite). Needs Node 24 only:  node ci/pricehist_test.js */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
const { DatabaseSync } = require("node:sqlite");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 700) : "")); } };
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 0.0006;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ph-")), root = path.join(__dirname, "..");
const H = { "X-Requested-With": "recipe-app" }, PORT = 3281, DB = path.join(tmp, "db", "app.db");
const start = () => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: DB, ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off" } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 200); })();
});
async function client(user = "admin", pw = "adminpass1") {
  const base = `http://127.0.0.1:${PORT}`;
  const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: user, password: pw }) });
  const ck = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (method, p, body) => { const res = await fetch(base + p, { method, headers: { ...H, Cookie: ck, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); let json = null; try { json = await res.json(); } catch { } return { status: res.status, json }; };
  return { call, v1: (m, p, b) => call(m, "/api/v1" + p, b) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let app = await start(), c = await client();
  try {
    await c.v1("POST", "/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg" });
    await c.v1("POST", "/ingredients", { name: "Butter", price: 4, packSize: 1, unit: "kg" });
    await sleep(30); await c.v1("PATCH", "/ingredients/flour", { price: 2.4 });
    await sleep(30); await c.v1("PATCH", "/ingredients/flour", { price: 4.8, packSize: 2 });
    await sleep(30); await c.v1("PATCH", "/ingredients/butter", { price: 5 });
    const rc = await c.v1("POST", "/recipes", { name: "Bread", servings: 4, items: [{ ingredient: "Flour", quantity: 500, unit: "g" }, { ingredient: "Butter", quantity: 100, unit: "g" }], steps: [{ text: "Bake." }] });
    const rid = rc.json.id;
    const mi = await c.v1("POST", "/menu-items", { name: "Toast plate", components: [{ type: "recipe", recipeId: rid, quantity: 1 }], netPrice: 5 });
    const mid = mi.json.id; ok("menu item created", !!mid, mi.json);

    let r = await c.v1("GET", "/ingredients/flour/price-history");
    const up = r.json.points.map((p) => p.unitPrice && p.unitPrice.value);
    ok("flour has a three-point series after two edits (added, +20%, new pack)", r.json.points.length === 3 && r.json.points[0].price === 2, r.json);
    ok("the unit price is compared fairly across a pack-size change", JSON.stringify(up) === JSON.stringify([2, 2.4, 2.4]), up);
    ok("each point names who and where", r.json.points[1].changedBy === "admin" && r.json.points[2].packSize === 2 && r.json.points[2].price === 4.8, r.json.points);
    r = await c.v1("GET", "/ingredients/butter/price-history"); ok("butter: 4 then 5", JSON.stringify(r.json.points.map((p) => p.price)) === "[4,5]", r.json);
    r = await c.v1("POST", "/ingredients", { name: "Salt", price: 1, packSize: 1, unit: "kg" }); r = await c.v1("GET", "/ingredients/salt/price-history");
    ok("an ingredient that was only added has one point", r.json.points.length === 1);

    // rename keeps the series
    await sleep(20); await c.v1("PATCH", "/ingredients/butter", { name: "Sweet butter" });
    r = await c.v1("GET", "/ingredients/sweet%20butter/price-history");
    ok("a renamed ingredient keeps its history", JSON.stringify(r.json.points.map((p) => p.price)) === "[4,5]", r.json.points);
    await c.v1("PATCH", "/ingredients/sweet%20butter", { name: "Butter" });

    // recipe cost trend: hand calculation. before: 0.5 kg x 2 + 0.1 kg x 4 = 1.40 -> 0.35 per serving; now: 0.5 x 2.4 + 0.1 x 5 = 1.70 -> 0.425
    r = await c.v1("GET", `/recipes/${rid}/cost-trend?days=180`); const pts = r.json.points;
    ok("the trend starts at the old cost and ends at today's", near(pts[0].cost, 0.35) && near(pts[pts.length - 1].cost, 0.425), pts);
    ok("it has the in-between steps (flour +20%, then butter)", pts.some((p) => near(p.cost, 0.4)) , pts.map((p) => p.cost));
    ok("the ingredient that moved it most is named", r.json.movedMost && r.json.movedMost.ingredient === "Flour" && near(r.json.movedMost.change, 0.05), r.json.movers);
    r = await c.v1("GET", `/menu-items/${mid}/cost-trend`); ok("menu item trend matches (1 serving of the recipe)", near(r.json.points[0].cost, 0.35) && near(r.json.points[r.json.points.length - 1].cost, 0.425) && r.json.points[0].foodCostPercent !== undefined, r.json.points);

    // groups: a line that names the group follows its default item
    await c.v1("POST", "/ingredients", { name: "Wholemeal", price: 3, packSize: 1, unit: "kg", group: "Flours" });
    await c.v1("PATCH", "/ingredients/flour", { group: "Flours", isDefault: true });
    const rg = await c.v1("POST", "/recipes", { name: "Group loaf", servings: 1, items: [{ ingredient: "Flours", quantity: 1000, unit: "g" }], steps: [{ text: "x" }] });
    r = await c.v1("GET", `/recipes/${rg.json.id}/cost-trend`);
    ok("a group line follows its default item's history", near(r.json.points[0].cost, 2) && near(r.json.points[r.json.points.length - 1].cost, 2.4), r.json.points);

    // --- time windows: move the flour edits 40 days back
    app.kill(); await sleep(600);
    const db = new DatabaseSync(DB); db.exec("UPDATE changes SET at = at - 40*86400000 WHERE kind = 'ingredient' AND k = 'flour' AND op = 'edit' AND summary LIKE '%price%'"); db.exec("UPDATE changes SET at = at - 100*86400000 WHERE kind = 'ingredient' AND k IN ('butter') AND op = 'add' AND ord = (SELECT MIN(ord) FROM changes c2 WHERE c2.kind = 'ingredient' AND c2.k = changes.k)"); db.exec("DELETE FROM changes WHERE kind = 'ingredient' AND k = 'flour' AND op = 'add'"); db.close();
    app = await start(); c = await client();
    r = await c.v1("GET", "/ingredients/flour/price-history"); ok("without an 'added' entry (older data) the series starts from the value before the first logged edit", r.json.points[0].at === null && r.json.points[0].price === 2 && r.json.points.length === 3, r.json.points);
    r = await c.v1("GET", "/price-changes?days=7"); const n7 = r.json.data.map((x) => x.ingredient);
    ok("last 7 days: only the butter change (and what is new)", n7.includes("Butter") && !n7.includes("Flour"), n7);
    r = await c.v1("GET", "/price-changes?days=90"); const f90 = r.json.data.find((x) => x.ingredient === "Flour");
    ok("last 90 days: flour from 2/kg to 2.4/kg = +20%", f90 && f90.percent === 20 && f90.from.unitPrice.value === 2 && f90.to.unitPrice.value === 2.4, f90);
    const b30 = (await c.v1("GET", "/price-changes?days=30")).json.data.find((x) => x.ingredient === "Butter");
    ok("butter +25%", b30 && b30.percent === 25, b30);
    r = await c.v1("GET", "/price-changes?days=90&minPercent=22"); ok("the 'rose more than' filter", r.json.data.length === 1 && r.json.data[0].ingredient === "Butter", r.json.data.map((x) => x.ingredient));
    ok("sorted by percentage, biggest first", (await c.v1("GET", "/price-changes?days=90")).json.data[0].ingredient === "Butter");
    ok("a bad period is refused", (await c.v1("GET", "/price-changes?days=0")).status === 400);

    r = await c.v1("GET", "/price-alerts"); const al = r.json;
    ok("alerts use a 10% default and a 30-day window", al.thresholdPercent === 10 && al.windowDays === 30 && al.ingredients.map((x) => x.ingredient).join() === "Butter", al);
    ok("affected recipes and menu items are listed", al.recipes.some((x) => x.name === "Bread" && x.ingredients.includes("Butter")) && al.menuItems.some((x) => x.name === "Toast plate"), al);
    ok("an unaffected recipe is not", !al.recipes.some((x) => x.name === "Group loaf"));
    r = await c.v1("PUT", "/price-alerts/threshold", { percent: 30 }); ok("an admin can set the threshold", r.status === 200);
    ok("a higher threshold removes the alert", (await c.v1("GET", "/price-alerts")).json.ingredients.length === 0);
    ok("a bad threshold is refused", (await c.v1("PUT", "/price-alerts/threshold", { percent: 0 })).status === 400);
    await c.v1("PUT", "/price-alerts/threshold", { percent: 10 });

    // roles
    await c.call("POST", "/api/users", { username: "mia", name: "Mia", role: "manager", password: "managerpass1" });
    await c.call("POST", "/api/users", { username: "cora", name: "Cora", role: "cook", password: "cookpass12" });
    const mia = await client("mia", "managerpass1"), cora = await client("cora", "cookpass12");
    ok("a manager can read them but not change the threshold", (await mia.v1("GET", "/price-alerts")).status === 200 && (await mia.v1("PUT", "/price-alerts/threshold", { percent: 5 })).status === 403);
    ok("cooks get no price history or alerts", (await cora.v1("GET", "/price-alerts")).status === 403 && (await cora.v1("GET", "/ingredients/flour/price-history")).status === 403 && (await cora.v1("GET", `/recipes/${rid}/cost-trend`)).status === 403 && (await cora.v1("GET", "/price-changes")).status === 403);
    ok("unknown ingredient is a 404", (await c.v1("GET", "/ingredients/nope/price-history")).status === 404);
  } catch (e) { fails++; console.log("FAIL exception", e); }
  try { app.kill(); } catch { }
  console.log(fails ? "FAILURES: " + fails : "ALL PASSED"); process.exit(fails ? 1 : 0);
})();
