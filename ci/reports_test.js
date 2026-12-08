"use strict";
/* Cost report /api/v1/reports/costs: hand-computed values, CSV escaping and the semicolon variant (own server, SQLite). */
const path = require("path"), os = require("os"), fs = require("fs");
const { spawn } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x).slice(0, 700) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rep-")), root = path.join(__dirname, "..");
const PORT = 3281, base = `http://127.0.0.1:${PORT}`, H = { "X-Requested-With": "recipe-app" };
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
    const raw = (m, p, b) => fetch(base + "/api/v1" + p, { method: m, headers: { ...H, Cookie: ck, ...(b !== undefined ? { "Content-Type": "application/json" } : {}) }, body: b === undefined ? undefined : JSON.stringify(b) });
    const v1 = async (m, p, b) => { const r = await raw(m, p, b); let j = null; try { j = await r.json(); } catch { } return { s: r.status, j }; };
    await v1("POST", "/ingredients", { name: "Flour", price: 2, packSize: 1, unit: "kg", allergens: { contains: ["gluten"], dietary: ["vegan"] } });
    await v1("POST", "/ingredients", { name: "Milk", price: 1, packSize: 1, unit: "l", allergens: { contains: ["milk"], dietary: ["vegetarian"] } });
    await v1("POST", "/ingredients", { name: "Salt", price: 1, packSize: 1, unit: "kg", allergens: { contains: [], dietary: ["vegan"] } });
    let r = await v1("POST", "/recipes", { name: "Bread", servings: 4, items: [{ ingredient: "Flour", quantity: 500, unit: "g" }, { ingredient: "Salt", quantity: 10, unit: "g" }] });
    const bread = r.j.id;
    await v1("POST", "/recipes", { name: "=HYPERLINK(\"x\"), \"quoted\"", servings: 2, items: [{ ingredient: "Salt", quantity: 100, unit: "g" }] });
    await v1("POST", "/recipes", { name: "Ghost", servings: 2, items: [{ ingredient: "Unpriced", quantity: 1, unit: "kg" }] });
    await v1("POST", "/menu-items", { name: "Toast", category: "Starters", netPrice: 2, components: [{ type: "recipe", recipeId: bread, quantity: 1 }, { type: "ingredient", ingredient: "Milk", quantity: 100, unit: "ml" }] });

    r = await v1("GET", "/reports/costs");
    const bd = r.j && r.j.data && r.j.data.find((x) => x.name === "Bread");
    ok("recipes report: bread total 1.01, 0.2525 per serving", r.s === 200 && bd && bd.totalCost === 1.01 && bd.costPerServing === 0.2525 && bd.servings === 4, r.j);
    ok("bread contains gluten and is vegan", bd && bd.contains === "Cereals containing gluten" && bd.vegan === "yes" && bd.mayContain === "", bd);
    const gh = r.j.data.find((x) => x.name === "Ghost");
    ok("a recipe with an unpriced line is flagged incomplete", gh && gh.incomplete === true && gh.unknownIngredients === 1, gh);
    ok("rows are sorted by name and counted", r.j.count === 3 && r.j.data.map((x) => x.name).join("|") === ["=HYPERLINK(\"x\"), \"quoted\"", "Bread", "Ghost"].sort((a, b) => a.localeCompare(b)).join("|"), r.j.data.map((x) => x.name));

    r = await v1("GET", "/reports/costs?of=menu");
    const t = r.j && r.j.data && r.j.data[0];
    ok("menu report: cost 0.3525, food cost 17.625 %, margin 1.6475", r.s === 200 && t && t.totalCost === 0.3525 && t.foodCostPercent === 17.625 && t.margin === 1.6475 && t.category === "Starters", r.j);
    ok("menu allergens roll up through the sub-recipe", t && t.contains === "Cereals containing gluten, Milk" && t.vegan === "no" && t.vegetarian === "yes", t);

    let c = await raw("GET", "/reports/costs?format=csv");
    let txt = await c.text(), lines = txt.split("\r\n");
    ok("CSV: type, attachment name, BOM and header", c.status === 200 && /text\/csv/.test(c.headers.get("content-type")) && /recipe-costs-\d{4}-\d\d-\d\d\.csv/.test(c.headers.get("content-disposition")) && lines[0].startsWith("Recipe,Servings,Total cost,Cost per serving"), lines[0]);
    ok("CSV: numbers are plain, quotes doubled, formulas neutralised", lines.includes("Bread,4,1.01,0.2525,no,Cereals containing gluten,,0,yes,yes") && lines.some((l) => l.startsWith("\"'=HYPERLINK(\"\"x\"\"), \"\"quoted\"\"\",2,0.1,0.05,")), lines);
    const bb = new Uint8Array(await (await raw("GET", "/reports/costs?format=csv")).arrayBuffer());
    ok("CSV starts with a UTF-8 byte order mark for Excel", bb[0] === 0xEF && bb[1] === 0xBB && bb[2] === 0xBF);
    c = await raw("GET", "/reports/costs?of=menu&format=csv&sep=semi");
    txt = await c.text(); lines = txt.split("\r\n");
    ok("semicolon CSV uses decimal commas", /^Toast;Starters;2;2;0;0,3525;17,625;1,6475;30;1,175;yes;no;/.test(lines[1]), lines[1]);
    ok("bad parameters are 400", (await v1("GET", "/reports/costs?of=x")).s === 400 && (await v1("GET", "/reports/costs?format=xml")).s === 400);
    const spec = await (await fetch(base + "/api/v1/openapi.json")).json();
    ok("openapi describes it", !!(spec.paths["/reports/costs"] && spec.paths["/reports/costs"].get));
    ok("signed-out callers are refused", (await fetch(base + "/api/v1/reports/costs")).status === 401);
  } finally { app.kill(); }
  console.log("FAILURES: " + fails); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
