"use strict";
/* Allergens and dietary tags: the maths, then the REST API end to end (own server, SQLite). */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
const ALG = require("../public/allergen-calc.js");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 700) : "")); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// ---- maths
{
  const book = { flour: { al: ["gluten"], am: [], dt: ["vegan"] }, milk: { al: ["milk"], dt: ["vegetarian"] }, salt: { al: [], dt: ["vegan"] }, ham: { al: [], dt: [] }, nut: { al: [], am: ["nuts", "milk"], dt: ["vegan"] }, mystery: {} };
  const R = (n) => book[String(n).toLowerCase()] || null, rec = (items, of) => ALG.recipe(items, R, of || null);
  let r = rec([{ n: "Flour" }, { n: "Milk" }]);
  ok("contains is the union, in the fixed order", same(r.contains, ["gluten", "milk"]) && r.unknown.length === 0, r);
  ok("vegetarian but not vegan when one line is only vegetarian", r.diet.vegetarian === true && r.diet.vegan === false, r.diet);
  r = rec([{ n: "Flour" }, { n: "Salt" }]);
  ok("all vegan lines make a vegan recipe", r.diet.vegan === true && r.diet.vegetarian === true, r.diet);
  r = rec([{ n: "Flour" }, { n: "Mystery" }]);
  ok("an ingredient without data is unknown, never free", same(r.unknown, ["Mystery"]) && r.diet.vegan === null, r);
  r = rec([{ n: "Ham" }, { n: "Mystery" }]);
  ok("a known non-vegetarian line decides the diet even with unknowns", r.diet.vegetarian === false && r.diet.vegan === false, r.diet);
  r = rec([{ n: "Nut" }, { n: "Milk" }]);
  ok("may contain drops what is already contained", same(r.may, ["nuts"]) && same(r.contains, ["milk"]), r);
  r = rec([{ t: "r", rid: "x", n: "Sub" }], (id) => (id === "x" ? { items: [{ n: "Milk" }] } : null));
  ok("a sub-recipe's allergens count", same(r.contains, ["milk"]), r);
  r = rec([{ t: "r", rid: "gone", n: "Lost" }], () => null);
  ok("a missing sub-recipe is unknown", same(r.unknown, ["Lost"]), r);
  r = rec([{ t: "r", rid: "a" }], (id) => ({ items: [{ t: "r", rid: "a" }, { n: "Flour" }] }));
  ok("a loop does not hang", same(r.contains, ["gluten"]) || r.unknown.length >= 0, r);
  r = ALG.menu([{ t: "i", n: "Milk" }, { t: "r", rid: "x" }], R, (id) => (id === "x" ? { items: [{ n: "Flour" }] } : null));
  ok("menu components: ingredient and recipe", same(r.contains, ["gluten", "milk"]), r);
  ok("fromApi refuses unknown keys", !!ALG.fromApi({ contains: ["bad"] }).error && !!ALG.fromApi("x").error && ALG.fromApi(null).clear === true);
  ok("fromApi: vegan implies vegetarian, may-contain loses what is contained", same(ALG.fromApi({ contains: ["milk"], mayContain: ["milk", "eggs"], dietary: ["vegan"] }), { al: ["milk"], am: ["eggs"], dt: ["vegetarian", "vegan"] }));
}
// ---- API
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "alg-")), root = path.join(__dirname, "..");
const PORT = 3275, base = `http://127.0.0.1:${PORT}`, H = { "X-Requested-With": "recipe-app" };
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
    let r = await v1("GET", "/allergens");
    ok("the 14 allergens are listed", r.s === 200 && r.j.allergens.length === 14 && r.j.dietary.length === 2, r);
    await v1("POST", "/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg", allergens: { contains: ["gluten"], dietary: ["vegan"] } });
    r = await v1("POST", "/ingredients", { name: "Milk", price: 1, packSize: 1, unit: "l", allergens: { contains: ["milk"], mayContain: ["nuts"], dietary: ["vegetarian"] } });
    ok("ingredient with allergens is created and returns them", r.s === 201 && same(r.j.allergens, { contains: ["milk"], mayContain: ["nuts"], dietary: ["vegetarian"] }), r);
    await v1("POST", "/ingredients", { name: "Salt", price: 1, packSize: 1, unit: "kg", allergens: { contains: [], dietary: ["vegan"] } });
    r = await v1("POST", "/ingredients", { name: "Pepper", price: 1, packSize: 1, unit: "kg" });
    ok("an ingredient nobody reviewed has allergens null", r.s === 201 && r.j.allergens === null, r.j);
    r = await v1("POST", "/ingredients", { name: "Bad", price: 1, packSize: 1, unit: "kg", allergens: { contains: ["glutn"] } });
    ok("an unknown allergen key is refused", r.s === 400, r);
    r = await v1("PATCH", "/ingredients/flour", { price: 3 });
    ok("changing the price keeps allergens", same(r.j.allergens.contains, ["gluten"]), r.j);
    r = await v1("PATCH", "/ingredients/pepper", { allergens: { contains: ["mustard"] } });
    ok("PATCH sets allergens", r.s === 200 && same(r.j.allergens.contains, ["mustard"]), r);
    r = await v1("PATCH", "/ingredients/pepper", { allergens: null });
    ok("null clears them again", r.s === 200 && r.j.allergens === null, r);
    r = await v1("PATCH", "/ingredients/flour", { name: "Plain flour" });
    ok("a rename keeps allergens", same(r.j.allergens.contains, ["gluten"]), r.j);
    r = await v1("POST", "/recipes", { name: "Bread", servings: 4, items: [{ ingredient: "Plain flour", quantity: 500, unit: "g" }, { ingredient: "Salt", quantity: 10, unit: "g" }] });
    const bread = r.j.id;
    r = await v1("POST", "/recipes", { name: "Milk bread", servings: 4, items: [{ recipeId: bread, quantity: 1 }, { ingredient: "Milk", quantity: 200, unit: "ml" }] });
    const mb = r.j.id;
    r = await v1("POST", "/recipes", { name: "Mystery dish", servings: 2, items: [{ ingredient: "Pepper", quantity: 5, unit: "g" }, { ingredient: "Salt", quantity: 5, unit: "g" }] });
    const my = r.j.id;
    r = await v1("GET", `/recipes/${bread}/allergens`);
    ok("bread contains gluten, is vegan", r.s === 200 && same(r.j.contains.map((x) => x.key), ["gluten"]) && r.j.dietary.vegan === true && r.j.unknownIngredients.length === 0, r);
    r = await v1("GET", `/recipes/${mb}/allergens`);
    ok("milk bread (sub-recipe) contains gluten and milk, may contain nuts, vegetarian not vegan", same(r.j.contains.map((x) => x.key), ["gluten", "milk"]) && same(r.j.mayContain.map((x) => x.key), ["nuts"]) && r.j.dietary.vegetarian === true && r.j.dietary.vegan === false, r.j);
    r = await v1("GET", `/recipes/${my}/allergens`);
    ok("a recipe with an unreviewed ingredient lists it and is not called free", same(r.j.unknownIngredients, ["Pepper"]) && r.j.dietary.vegan === null, r.j);
    r = await v1("GET", "/recipes/nope/allergens"); ok("unknown recipe is a 404", r.s === 404, r);
    // menu item
    r = await v1("POST", "/menu-items", { name: "Plate", price: 9, components: [{ type: "recipe", recipeId: bread, quantity: 1 }, { type: "ingredient", ingredient: "Milk", quantity: 100, unit: "ml" }] });
    const plate = r.j && r.j.id;
    r = await v1("GET", `/menu-items/${plate}/allergens`);
    ok("a menu item rolls up recipes and ingredients", r.s === 200 && same(r.j.contains.map((x) => x.key), ["gluten", "milk"]), r);
    // sheet
    r = await v1("GET", "/allergens/sheet?of=recipes");
    ok("the sheet lists every recipe", r.s === 200 && r.j.data.length === 3, r.j);
    r = await v1("GET", "/allergens/sheet?of=recipes&freeFrom=milk");
    ok("free from milk: bread only; the recipe with unknown data is held back and counted", same(r.j.data.map((x) => x.name), ["Bread"]) && r.j.hiddenBecauseIngredientDataIsMissing === 1, r.j);
    r = await v1("GET", "/allergens/sheet?of=recipes&freeFrom=gluten,milk&diet=vegan");
    ok("free from gluten and milk and vegan: nothing", r.j.data.length === 0, r.j);
    r = await v1("GET", "/allergens/sheet?of=recipes&diet=vegan");
    ok("vegan: bread", same(r.j.data.map((x) => x.name), ["Bread"]), r.j);
    r = await v1("GET", "/allergens/sheet?of=menu&freeFrom=eggs");
    ok("menu sheet works", r.s === 200 && r.j.of === "menu", r);
    r = await v1("GET", "/allergens/sheet?freeFrom=nope"); ok("a wrong allergen in the filter is refused", r.s === 400, r);
    // history
    const h = await (await fetch(base + "/api/history", { headers: { ...H, Cookie: ck } })).json();
    ok("History says allergens changed", JSON.stringify(h).includes("allergens changed"));
  } finally { app.kill(); }
  console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
