"use strict";
/* Yield per line and sub-recipes through the REST API: cost, loops, nutrition and stock deduction. Starts its own server (SQLite). */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 700) : "")); } };
const near = (a, b) => Math.abs(a - b) < 1e-6;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sub-")), root = path.join(__dirname, "..");
const PORT = 3274, base = `http://127.0.0.1:${PORT}`, H = { "X-Requested-With": "recipe-app" };
const start = () => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(PORT), SQLITE_PATH: path.join(tmp, "app.db"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BACKUP_TIME: "off" } });
  const t0 = Date.now(); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  (async function w() { try { if ((await fetch(base + "/healthz")).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("no start " + out)); } setTimeout(w, 150); })();
});
(async () => {
  const app = await start();
  try {
    const r0 = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "adminpass1" }) });
    const ck = (r0.headers.get("set-cookie") || "").split(";")[0];
    const v1 = async (m, p, b) => { const r = await fetch(base + "/api/v1" + p, { method: m, headers: { ...H, Cookie: ck, ...(b !== undefined ? { "Content-Type": "application/json" } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) }); let j = null; try { j = await r.json(); } catch { } return { s: r.status, j }; };
    await v1("POST", "/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg", nutrition: { energyKcal: 364, fat: 1, carbohydrate: 76, protein: 10 } });
    await v1("POST", "/ingredients", { name: "Butter", price: 10, packSize: 1, unit: "kg" });
    let r = await v1("POST", "/recipes", { name: "Dough", servings: 4, items: [{ ingredient: "Flour", quantity: 400, unit: "g" }, { ingredient: "Butter", quantity: 100, unit: "g", yieldPercent: 50 }] });
    ok("recipe with a yield is created", r.s === 201 && r.j.items[1].yieldPercent === 50, r);
    const dough = r.j.id;
    r = await v1("GET", `/recipes/${dough}/cost`);
    ok("dough: 0.80 flour + 100 g butter at 50% yield (= 200 g = 2.00) = 2.80, 0.70 per serving", near(r.j.totalCost, 2.8) && near(r.j.costPerServing, 0.7), r.j);
    r = await v1("POST", "/recipes", { name: "Bad yield", servings: 1, items: [{ ingredient: "Flour", quantity: 1, unit: "g", yieldPercent: 150 }] });
    ok("yield above 100 is refused", r.s === 400, r);
    r = await v1("POST", "/recipes", { name: "Pie", servings: 2, items: [{ recipeId: dough, quantity: 2 }, { ingredient: "Flour", quantity: 100, unit: "g" }] });
    ok("pie with a sub-recipe line is created", r.s === 201 && r.j.items[0].recipeId === dough, r);
    const pie = r.j.id;
    r = await v1("GET", `/recipes/${pie}/cost`);
    ok("pie: 2 of 4 servings of dough (1.40) + 0.20 flour = 1.60, 0.80 per serving", near(r.j.totalCost, 1.6) && near(r.j.costPerServing, 0.8), r.j);
    r = await v1("PATCH", `/recipes/${dough}`, { items: [{ recipeId: pie, quantity: 1 }] });
    ok("dough cannot use the pie that uses dough (loop)", r.s === 400, r);
    r = await v1("PATCH", `/recipes/${pie}`, { items: [{ recipeId: pie, quantity: 1 }] });
    ok("a recipe cannot use itself", r.s === 400, r);
    r = await v1("POST", "/recipes", { name: "X", servings: 1, items: [{ recipeId: "nope", quantity: 1 }] });
    ok("unknown sub-recipe is refused", r.s === 400, r);
    // a price change reaches the pie through the dough
    await v1("PATCH", "/ingredients/flour", { price: 4 });
    r = await v1("GET", `/recipes/${pie}/cost`);
    ok("flour at 4: dough 1.60 + 2.00 = 3.60, pie = 1.80 + 0.40 = 2.20", near(r.j.totalCost, 2.2), r.j);
    // nutrition: flour 200 g via dough + 100 g = 300 g, 364 kcal per 100 g
    r = await v1("GET", `/recipes/${pie}/nutrition`);
    const kcal = JSON.stringify(r.j);
    ok("pie nutrition counts the sub-recipe's flour (300 g = 1092 kcal, 546 per serving)", r.s === 200 && /546/.test(kcal) && /1092/.test(kcal), r.j);
    // stock: flour 5 kg, butter 1 kg; make the pie
    const st = (await v1("GET", "/inventory/stations")).j.data[0].id;
    const loc = (await v1("POST", "/inventory/locations", { name: "Store", station: st })).j.id;
    await v1("POST", "/inventory/adjust", { changes: [{ item: "flour", location: loc, set: 5 }, { item: "butter", location: loc, set: 1 }] });
    r = await v1("POST", "/inventory/make", { recipe: pie, servings: 2, station: st, dryRun: true });
    const L = Object.fromEntries((r.j.lines || []).map((x) => [x.item, x]));
    ok("making the pie needs 0.3 kg flour and 0.1 kg butter (yield 50% doubles the butter)", r.s === 200 && near(L.flour.need, 0.3) && near(L.butter.need, 0.1), r.j);
  } finally { app.kill(); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
