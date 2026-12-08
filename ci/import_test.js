"use strict";
/* Recipe import, end to end, with no outside network: stand-in Mealie, recipe-site and USDA servers, and two real
   app servers (one allowing private addresses, one not). Needs no running server and no Docker:
     node ci/import_test.js */
const http = require("http");
const path = require("path");
const os = require("os");
const fs = require("fs");
const { spawn } = require("child_process");
const I = require("../importer");

let fails = 0;
const ok = (name, cond, extra) => { if (cond) console.log("PASS " + name); else { fails++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + JSON.stringify(extra) : "")); } };
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b });

/* ---------- pure functions ---------- */
const P = (t) => { const p = I.parseLine(t); return [p.q, p.u, p.name]; };
eq("parse: mixed fraction + unit", P("2 1/2 cups all-purpose flour, sifted"), [2.5, "cup", "all-purpose flour"]);
eq("parse: unicode fraction", P("1½ tsp salt"), [1.5, "tsp", "salt"]);
eq("parse: glued unit", P("200g butter, softened"), [200, "g", "butter"]);
eq("parse: count", P("3 large eggs"), [3, "each", "large eggs"]);
eq("parse: bracketed size", P("1 (14 oz) can chopped tomatoes"), [14, "oz", "chopped tomatoes"]);
eq("parse: multiplier", P("2 x 400 g tomatoes"), [800, "g", "tomatoes"]);
eq("parse: Dutch tablespoon", P("2 el olijfolie"), [2, "tbsp", "olijfolie"]);
eq("parse: Dutch gram", P("250 gram bloem"), [250, "g", "bloem"]);
eq("parse: deciliter", P("2 dl melk"), [200, "ml", "melk"]);
eq("parse: range averages", P("2-3 cloves garlic, minced"), [2.5, "each", "garlic"]);
eq("parse: no quantity", P("Salt and pepper to taste"), [0, "g", "Salt and pepper"]);
eq("parse: pinch is approximate", (({ q, u, name, approx }) => [q, u, name, approx])(I.parseLine("a pinch of salt")), [0.0625, "tsp", "salt", true]);
eq("parse: note in brackets after unit", (({ q, u, name, note }) => [q, u, name, note])(I.parseLine("100 ml (about 1/2 cup) milk")), [100, "ml", "milk", "about 1/2 cup"]);
const names = ["Flour", "Olive oil", "Eggs", "Butter, unsalted", "Onion"].map((n) => ({ name: n, kind: "ingredient" }));
eq("match: all-purpose flour -> Flour", I.match("all-purpose flour", names).name, "Flour");
eq("match: plural and adjective", I.match("large eggs", names).name, "Eggs");
eq("match: exact name keeps its type", I.match("flour", names).type, "exact");
eq("match: unrelated stays unmatched", I.match("saffron", names).type, "none");
eq("nutrition: sodium mg to salt g", I.statedNutrition({ calories: "250 kcal", sodiumContent: "400 mg", fatContent: "10 g" }), { kcal: 250, fat: 10, sat: null, carb: null, sugar: null, fiber: null, protein: null, salt: 1 });

const PAGE = (extra = "") => `<!doctype html><html><head><title>Pancakes</title><meta property="og:image" content="/img/c.png">
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "x" }, { "@type": ["Recipe"], name: "Fluffy pancakes &amp; syrup", recipeYield: ["4", "4 servings"],
  image: ["/img/a.png", { "@type": "ImageObject", url: "/img/b.jpg" }], recipeIngredient: ["200 g flour", "2 large eggs", "300 ml milk", "1 tbsp sugar", "A pinch of salt", "saffron threads"],
  recipeInstructions: [{ "@type": "HowToSection", name: "Batter", itemListElement: [{ "@type": "HowToStep", text: "Whisk everything." }, { "@type": "HowToStep", text: "Rest 10 minutes." }] }, "Fry in butter &amp; serve."],
  nutrition: { "@type": "NutritionInformation", calories: "310 calories", fatContent: "9 g", saturatedFatContent: "3 g", carbohydrateContent: "45 g", sugarContent: "8 g", fiberContent: "2 g", proteinContent: "8 g", sodiumContent: "200 mg" } }] })}</script>${extra}</head><body></body></html>`;
const ex = I.extractRecipe(PAGE(), "http://site.test/pancakes");
ok("page: finds the recipe inside @graph", ex && ex.name === "Fluffy pancakes & syrup", ex && ex.name);
ok("page: servings from a list", ex && ex.servings === 4);
ok("page: 6 ingredients", ex && ex.ingredients.length === 6);
eq("page: steps from sections and strings", ex && ex.steps, ["Whisk everything.", "Rest 10 minutes.", "Fry in butter & serve."]);
eq("page: picture candidates, absolute and de-duplicated", ex && ex.images, ["http://site.test/img/a.png", "http://site.test/img/b.jpg", "http://site.test/img/c.png"]);
ok("page: nutrition per serving", ex && ex.nutrition && ex.nutrition.kcal === 310 && ex.nutrition.salt === 0.5, ex && ex.nutrition);
ok("page: no recipe data gives null", I.extractRecipe("<html><body>hello</body></html>", "http://x.test/") === null);

/* a real page (RecipeTin Eats, captured from the live site with the reviews removed) */
const RT = I.extractRecipe(fs.readFileSync(path.join(__dirname, "fixtures", "recipetineats-pancakes.html"), "utf8"), "https://www.recipetineats.com/pancake-recipe/");
ok("real page: name, servings from a list, 8 ingredients", RT.name === "Simple, Fluffy Pancakes" && RT.servings === 13 && RT.ingredients.length === 8, [RT.name, RT.servings, RT.ingredients.length]);
eq("real page: the same picture at four sizes is one candidate, plus the og:image", RT.images, ["https://www.recipetineats.com/tachyon/2017/06/Pancakes-SQ.jpg", "https://www.recipetineats.com/tachyon/2017/06/Pancakes-featured.jpg"]);
const RTP = RT.ingredients.map((t) => I.parseLine(t));
eq("real page: flour with a bracketed note", [RTP[0].q, RTP[0].u, RTP[0].name], [2, "cup", "plain / all purpose flour"]);
eq("real page: 'Pinch of salt'", [RTP[3].q, RTP[3].u, RTP[3].name, RTP[3].approx], [0.0625, "tsp", "salt", true]);
eq("real page: a doubled unit word ('cups cups milk')", [RTP[5].q, RTP[5].u, RTP[5].name], [1.75, "cup", "milk"]);
eq("real page: note after a bracket that starts with a comma", [RTP[7].q, RTP[7].u, RTP[7].name], [4, "tsp", "butter"]);
eq("real page: only calories given", RT.nutrition && RT.nutrition.kcal, 108);
eq("real page: HTML entities decoded in steps", RT.steps[2].includes("4.5\" circle"), true);

/* ---------- stand-in servers ---------- */
const PNG = (n) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, n)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([40, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(40, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 9)]);
const TOKEN = "mealie-token-123";
const MEALIE = {
  r1: { id: "11111111-aaaa", slug: "tomato-soup", name: "Tomato soup", recipeServings: 4, recipeYieldQuantity: 0, recipeYield: "",
    recipeIngredient: [
      { quantity: 500, unit: { name: "gram", abbreviation: "g" }, food: { name: "Tomatoes" }, note: "ripe", display: "500 g Tomatoes ripe", originalText: "" },
      { quantity: 2, unit: { name: "eetlepel", abbreviation: "el" }, food: { name: "Olive oil" }, note: "", display: "2 el Olive oil" },
      { quantity: 3, unit: null, food: { name: "Eggs" }, note: "", display: "3 Eggs" },
      { quantity: 0, unit: null, food: null, note: "1 bunch fresh basil", display: "1 bunch fresh basil", originalText: "1 bunch fresh basil" },
      { quantity: 1, unit: { name: "bijzondere maat" }, food: { name: "Exotic spice" }, note: "", display: "1 bijzondere maat Exotic spice" }],
    recipeInstructions: [{ text: "Roast the tomatoes." }, { title: "Blend", text: "Blend until smooth." }],
    nutrition: { calories: "120", fatContent: "6", proteinContent: "3", sodiumContent: "300", carbohydrateContent: "14" } },
  r2: { id: "22222222-bbbb", slug: "plain-bread", name: "Plain bread", recipeServings: 0, recipeYieldQuantity: 8, recipeYield: "8 slices", recipeIngredient: [{ quantity: 500, unit: { name: "gram", abbreviation: "g" }, food: { name: "Flour" }, display: "500 g Flour" }], recipeInstructions: [{ text: "Bake." }], nutrition: {} },
};
const hits = { mealie: 0, usda: 0 };
function stub(req, res) {
  const u = new URL(req.url, "http://x"), p = u.pathname, json = (c, o) => { res.writeHead(c, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  const authed = req.headers.authorization === "Bearer " + TOKEN;
  if (p === "/api/app/about") return json(200, { version: "v2.8.0" });
  if (p === "/api/users/self") return authed ? json(200, { username: "john", email: "j@x" }) : json(401, { detail: "Unauthorized" });
  if (p.startsWith("/api/recipes") || p.startsWith("/api/media")) {
    hits.mealie++;
    if (!authed && p.startsWith("/api/recipes")) return json(401, { detail: "Unauthorized" });
    if (p === "/api/recipes") return json(200, { page: 1, per_page: 100, total: 2, total_pages: 1, items: [{ id: MEALIE.r1.id, slug: "tomato-soup", name: "Tomato soup", tags: [{ name: "soup" }], recipeCategory: [] }, { id: MEALIE.r2.id, slug: "plain-bread", name: "Plain bread", tags: [], recipeCategory: [] }] });
    const m = /^\/api\/recipes\/([\w-]+)$/.exec(p); if (m) { const r = Object.values(MEALIE).find((x) => x.slug === m[1]); return r ? json(200, r) : json(404, { detail: "nope" }); }
    if (/^\/api\/media\/recipes\/11111111-aaaa\/images\/original\.webp$/.test(p)) { res.writeHead(200, { "Content-Type": "image/webp" }); return res.end(WEBP); }
    return json(404, {});
  }
  if (p === "/site/pancakes") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(PAGE().replace(/http:\/\/site\.test/g, "")); }
  if (p === "/site/single") { res.writeHead(200, { "Content-Type": "text/html" }); return res.end(PAGE().replace(/"image":\[[^\]]*\]/, '"image":"/img/a.png"').replace('<meta property="og:image" content="/img/c.png">', "")); }
  if (p === "/site/empty") { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<html><body>no recipe</body></html>"); }
  if (p === "/site/blocked") { res.writeHead(403); return res.end("no"); }
  if (p === "/img/a.png") { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(PNG(1)); }
  if (p === "/img/b.jpg") { res.writeHead(200, { "Content-Type": "image/jpeg" }); return res.end(JPG); }
  if (p === "/img/c.png") { res.writeHead(200, { "Content-Type": "image/png" }); return res.end(PNG(1)); } /* same bytes as a.png: de-duplicated */
  if (p === "/fdc/v1/foods/search") {
    hits.usda++;
    const q = (u.searchParams.get("query") || "").toLowerCase();
    const food = (d, id, kcal) => ({ fdcId: id, description: d, dataType: "SR Legacy", foodNutrients: [{ nutrientNumber: "208", value: kcal, unitName: "KCAL" }, { nutrientNumber: "203", value: 10, unitName: "G" }, { nutrientNumber: "204", value: 1, unitName: "G" }, { nutrientNumber: "205", value: 70, unitName: "G" }] });
    return json(200, { foods: q.includes("flour") ? [food("Wheat flour, white, all-purpose, enriched", 168, 364)] : q.includes("sugar") ? [food("Sugars, granulated", 172, 387)] : q.includes("egg") ? [food("Egg, whole, raw, fresh", 171, 143)] : [] });
  }
  if (/^\/fdc\/v1\/food\/\d+$/.test(p)) return json(200, { foodPortions: [{ gramWeight: 125, amount: 1, measureUnit: { name: "cup" }, modifier: "" }, { gramWeight: 50, amount: 1, measureUnit: { name: "undetermined" }, modifier: "large" }] });
  if (p === "/search") return json(200, { hits: [] });
  json(404, { error: "not found: " + p });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "imp-"));
const root = path.join(__dirname, "..");
const startApp = (port, stubPort, allowPrivate) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(port), SQLITE_PATH: path.join(tmp, "db" + port + ".sqlite"), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", USDA_BASE: "http://127.0.0.1:" + stubPort, OFF_SEARCH_BASE: "http://127.0.0.1:" + stubPort, USDA_API_KEY: "k", BARCODE_ALLOW_PRIVATE: allowPrivate ? "true" : "false" } });
  let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  const t0 = Date.now();
  (async function wait() { try { const r = await fetch(`http://127.0.0.1:${port}/healthz`); if (r.ok) return resolve(p); } catch { /* not up yet */ } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("server did not start: " + out)); } setTimeout(wait, 200); })();
});
async function client(port) {
  const base = `http://127.0.0.1:${port}`, H = { "Content-Type": "application/json", "X-Requested-With": "recipe-app" };
  const r = await fetch(base + "/api/login", { method: "POST", headers: H, body: JSON.stringify({ username: "admin", password: "adminpass1" }) });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  const call = async (method, p, body) => {
    const res = await fetch(base + "/api/v1" + p, { method, headers: { ...H, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString("utf8")); } catch { /* binary */ }
    return { status: res.status, json, buf };
  };
  return { call, anon: (p) => fetch(base + "/api/v1" + p, { headers: { "X-Requested-With": "recipe-app" } }).then((r) => r.status) };
}

(async () => {
  const sv = http.createServer(stub); await new Promise((r) => sv.listen(0, "127.0.0.1", r));
  const sp = sv.address().port, SITE = `http://127.0.0.1:${sp}`;
  const app = await startApp(3231, sp, true), app2 = await startApp(3232, sp, false);
  try {
    const c = await client(3231);
    ok("import needs a sign-in", (await c.anon("/import/settings")) === 401);
    /* price list the matcher works against */
    for (const [name, price, pq, unit] of [["Flour", 1.2, 1, "kg"], ["Olive oil", 8, 1, "l"], ["Eggs", 3, 12, "each"], ["Tomatoes (canned)", 1, 400, "g"]]) {
      const r = await c.call("POST", "/ingredients", { name, price, packSize: pq, unit }); if (r.status !== 201) ok("setup ingredient " + name, false, r.json);
    }

    /* settings */
    let r = await c.call("GET", "/import/settings");
    ok("settings start empty", r.status === 200 && r.json.mealie.configured === false && r.json.editable === true, r.json);
    r = await c.call("PUT", "/import/settings", { mealie: { url: "ftp://nope" } });
    ok("settings: only http(s) addresses", r.status === 400, r.json);
    r = await c.call("PUT", "/import/settings", { mealie: { url: `http://127.0.0.1:${sp}/`, token: TOKEN } });
    ok("settings saved, token masked", r.status === 200 && r.json.mealie.configured && r.json.mealie.token.startsWith("••••") && !JSON.stringify(r.json).includes(TOKEN), r.json);
    r = await c.call("PUT", "/import/settings", { mealie: { token: "••••" + TOKEN.slice(-4) } });
    ok("settings: the masked token does not overwrite the real one", (await c.call("POST", "/import/mealie/test", {})).json.ok === true);
    r = await c.call("POST", "/import/mealie/test", { token: "wrong" });
    ok("test connection: wrong token explained", r.json.ok === false && /token/i.test(r.json.error), r.json);
    r = await c.call("POST", "/import/mealie/test", {});
    ok("test connection: ok with version and user", r.json.ok && r.json.version === "v2.8.0" && r.json.user === "john", r.json);
    ok("test connection reports the time it took", typeof r.json.ms === "number", r.json);
    r = await c.call("POST", "/nutrition/test", { source: "usda" });
    ok("nutrition test: USDA answers with a time", r.status === 200 && r.json.ok === true && typeof r.json.ms === "number", r.json);
    r = await c.call("POST", "/nutrition/test", { source: "off" });
    ok("nutrition test: Open Food Facts stand-in answers", r.status === 200 && r.json.ok === true, r.json);
    r = await c.call("POST", "/nutrition/test", { source: "nope" });
    ok("nutrition test: unknown source refused", r.status === 400, r);
    r = await c.call("POST", "/inventory/providers/goupc/test", {});
    ok("barcode test: a key-only service without a key says so, without calling out", r.status === 200 && r.json.ok === false && /key/i.test(r.json.error), r.json);
    r = await c.call("POST", "/inventory/providers/zzz/test", {});
    ok("barcode test: unknown service refused", r.status >= 400, r);
    const doc = await c.call("GET", "/export");
    ok("the stored token is not readable through the export", !JSON.stringify(doc.json).includes(TOKEN));

    /* Mealie list and preview */
    r = await c.call("GET", "/import/mealie/recipes");
    ok("mealie list", r.status === 200 && r.json.total === 2 && r.json.data[0].slug === "tomato-soup" && r.json.data.every((x) => x.imported === false), r.json);
    r = await c.call("POST", "/import/preview", { mealie: ["tomato-soup", "plain-bread", "missing-one"] });
    ok("preview: two drafts, one error", r.status === 200 && r.json.drafts.length === 2 && r.json.errors.length === 1 && r.json.errors[0].ref === "missing-one", r.json);
    const soup = r.json.drafts.find((d) => d.name === "Tomato soup"), bread = r.json.drafts.find((d) => d.name === "Plain bread");
    ok("preview: servings from Mealie", soup.servings === 4 && bread.servings === 8 && !soup.servingsGuessed, [soup.servings, bread.servings]);
    const L = (d, t) => d.lines.find((l) => l.text.includes(t));
    ok("preview: parsed Mealie line in grams", L(soup, "Tomatoes").q === 500 && L(soup, "Tomatoes").u === "g", L(soup, "Tomatoes"));
    ok("preview: Dutch unit el becomes tbsp", L(soup, "Olive oil").q === 2 && L(soup, "Olive oil").u === "tbsp" && L(soup, "Olive oil").n === "Olive oil" && L(soup, "Olive oil").match === "exact", L(soup, "Olive oil"));
    ok("preview: no unit means each, matched to Eggs", L(soup, "Eggs").u === "each" && L(soup, "Eggs").n === "Eggs", L(soup, "Eggs"));
    ok("preview: tomatoes linked to the canned entry as a close match", L(soup, "Tomatoes").match === "close" && L(soup, "Tomatoes").n === "Tomatoes (canned)", L(soup, "Tomatoes"));
    ok("preview: a text-only Mealie line is parsed from its text", L(soup, "basil").n === "Basil" && L(soup, "basil").create === true && L(soup, "basil").noQty === false, L(soup, "basil"));
    ok("preview: an unknown unit is kept as a line to check", L(soup, "Exotic").create === true && L(soup, "Exotic").u, L(soup, "Exotic"));
    ok("preview: steps", soup.steps.length === 2 && soup.steps[1] === "Blend: Blend until smooth.", soup.steps);
    ok("preview: Mealie nutrition kept as reference (sodium to salt)", soup.nutrition && soup.nutrition.kcal === 120 && soup.nutrition.salt === 0.8, soup.nutrition);
    ok("preview: one Mealie picture is chosen automatically", soup.images.length === 1 && soup.image === soup.images[0].id && soup.needsImage === false, soup.images);
    ok("preview: recipe without a picture", bread.images.length === 0 && bread.image === null);
    const pic = await c.call("GET", "/images/" + soup.image);
    ok("preview: the staged picture can be shown by the app", pic.status === 200 && pic.buf.subarray(8, 12).toString() === "WEBP");

    /* commit */
    soup.lines.find((l) => l.text.includes("Exotic")).n = "Saffron";
    r = await c.call("POST", "/import/commit", { drafts: [soup, bread], autoNutrition: false });
    ok("commit: two recipes", r.status === 201 && r.json.recipes.length === 2, r.json);
    ok("commit: new ingredients created without a price", r.json.newIngredients.includes("Basil") && r.json.newIngredients.includes("Saffron"), r.json.newIngredients);
    const rid = r.json.recipes.find((x) => x.name === "Tomato soup").id;
    const rec = await c.call("GET", "/recipes/" + rid);
    ok("commit: recipe saved with lines, steps and photo", rec.json.items.length === 5 && rec.json.steps.length === 2 && rec.json.photos.length === 1 && rec.json.servings === 4, rec.json);
    const cost = await c.call("GET", "/recipes/" + rid + "/cost");
    const flourCost = (await c.call("GET", "/recipes/" + r.json.recipes.find((x) => x.name === "Plain bread").id + "/cost")).json;
    ok("commit: cost uses the price list (500 g flour at 1.20/kg = 0.60)", flourCost.totalCost === 0.6, flourCost);
    ok("commit: lines without a price are flagged, not guessed", cost.json.incomplete === true);
    r = await c.call("GET", "/recipes/" + rid + "/nutrition");
    ok("recipe nutrition carries the source's own figures as a reference", r.json.reference && r.json.reference.from === "Mealie" && r.json.reference.perServing.energyKcal === 120, r.json.reference);
    r = await c.call("GET", "/import/mealie/recipes");
    ok("mealie list marks recipes already imported", r.json.data.every((x) => x.imported === true), r.json.data.map((x) => x.imported));
    r = await c.call("POST", "/import/preview", { mealie: ["tomato-soup"] });
    ok("preview warns when a recipe was imported before", r.json.drafts[0].alreadyImported === "Tomato soup", r.json.drafts[0].alreadyImported);
    {
      const s2 = r.json.drafts[0], tl = L(s2, "Tomatoes");
      ok("learning: the match accepted in the first import is applied first now", tl.match === "learned" && tl.n === "Tomatoes (canned)" && tl.score === 1, tl);
      ok("learning: a line that already matched by name is not learned", (await c.call("GET", "/import/settings")).json.learned === 1);
      // the person corrects it to another ingredient: the new choice replaces the old one
      const ed = JSON.parse(JSON.stringify(s2)); L(ed, "Tomatoes").n = "Eggs";
      const cr = await c.call("POST", "/import/commit", { drafts: [ed], autoNutrition: false });
      r = await c.call("POST", "/import/preview", { mealie: ["tomato-soup"] });
      ok("learning: a correction replaces the remembered match", cr.status === 201 && L(r.json.drafts[0], "Tomatoes").n === "Eggs" && L(r.json.drafts[0], "Tomatoes").match === "learned", L(r.json.drafts[0], "Tomatoes"));
      // turning it into a new ingredient forgets it
      const ed2 = JSON.parse(JSON.stringify(r.json.drafts[0])); L(ed2, "Tomatoes").n = "Brand new tomato thing";
      await c.call("POST", "/import/commit", { drafts: [ed2], autoNutrition: false });
      r = await c.call("POST", "/import/preview", { mealie: ["tomato-soup"] });
      ok("learning: choosing a new ingredient forgets the match", L(r.json.drafts[0], "Tomatoes").match !== "learned", L(r.json.drafts[0], "Tomatoes"));
      r = await c.call("DELETE", "/import/learned");
      ok("learning: forget all", r.status === 200 && (await c.call("GET", "/import/settings")).json.learned === 0, r.json);
    }

    /* web pages */
    r = await c.call("POST", "/import/preview", { urls: [SITE + "/site/pancakes", SITE + "/site/empty", SITE + "/site/blocked", "not a url"] });
    ok("web: one draft, three explained errors", r.json.drafts.length === 1 && r.json.errors.length === 3, r.json.errors);
    ok("web: errors say what went wrong", r.json.errors.some((e) => /No recipe data/.test(e.error)) && r.json.errors.some((e) => /403/.test(e.error)) && r.json.errors.some((e) => /valid web address/.test(e.error)), r.json.errors);
    const pan = r.json.drafts[0];
    ok("web: title decoded, servings 4", pan.name === "Fluffy pancakes & syrup" && pan.servings === 4);
    ok("web: ingredient lines parsed and matched", L(pan, "flour").q === 200 && L(pan, "flour").n === "Flour" && L(pan, "eggs").n === "Eggs" && L(pan, "pinch").approx === true && L(pan, "saffron").n === "Saffron" && L(pan, "saffron").match === "close" && L(pan, "saffron").noQty === true, pan.lines);
    ok("web: three candidate pictures minus the duplicate = two, and none chosen", pan.images.length === 2 && pan.image === null && pan.needsImage === true, pan.images);
    ok("web: every candidate can be shown as a thumbnail by the app", (await Promise.all(pan.images.map((i) => c.call("GET", "/images/" + i.id)))).every((x) => x.status === 200));
    const keep = pan.images[1].id, drop = pan.images[0].id;
    pan.image = keep;
    r = await c.call("POST", "/import/commit", { drafts: [pan], autoNutrition: true });
    ok("commit: the chosen picture is attached", r.status === 201 && (await c.call("GET", "/recipes/" + r.json.recipes[0].id)).json.photos[0] === keep, r.json);
    ok("commit: the picture that was not chosen is deleted", (await c.call("GET", "/images/" + drop)).status === 404);
    ok("auto nutrition: Sugar was found in USDA, the others were reported as missing", r.json.nutritionFilled.length === 1 && r.json.nutritionFilled[0].ingredient === "Sugar" && r.json.nutritionFilled[0].database === "USDA" && r.json.nutritionMissing.includes("Milk") && r.json.nutritionMissing.includes("Salt"), r.json);
    const sug = (await c.call("GET", "/ingredients/sugar")).json;
    ok("auto nutrition: values per 100 g, grams per ml and per piece, and the source are stored", sug.nutrition && sug.nutrition.energyKcal === 387 && sug.nutrition.gramsPerPiece === 50 && Math.abs(sug.nutrition.gramsPerMl - 0.528) < 0.002 && sug.nutrition.source.database === "usda", sug.nutrition);
    ok("auto nutrition: an ingredient that already existed is left alone", (await c.call("GET", "/ingredients/flour")).json.nutrition === null);
    r = await c.call("POST", "/import/preview", { urls: [SITE + "/site/single"] });
    ok("web: a single picture is chosen automatically", r.json.drafts[0].images.length === 1 && r.json.drafts[0].image === r.json.drafts[0].images[0].id && !r.json.drafts[0].needsImage, r.json.drafts[0].images);
    ok("limits: more than 25 at once is refused", (await c.call("POST", "/import/preview", { urls: Array.from({ length: 26 }, (_, i) => SITE + "/site/pancakes?" + i) })).status === 400);
    ok("commit validates servings", (await c.call("POST", "/import/commit", { drafts: [{ name: "x", servings: 0, lines: [] }] })).status === 400);
    ok("commit rejects a picture that isn't there", (await c.call("POST", "/import/commit", { drafts: [{ name: "x", servings: 2, lines: [], image: "0".repeat(24) }] })).status === 400);
    ok("commit rejects an unknown unit", (await c.call("POST", "/import/commit", { drafts: [{ name: "x", servings: 2, lines: [{ n: "a", q: 1, u: "bogus" }] }] })).status === 400);

    /* a server that doesn't allow private addresses: web pages blocked, the configured Mealie still reachable */
    const c2 = await client(3232);
    await c2.call("PUT", "/import/settings", { mealie: { url: SITE, token: TOKEN } });
    r = await c2.call("POST", "/import/preview", { urls: [SITE + "/site/pancakes"] });
    ok("private network: a web address on 127.0.0.1 is refused", r.json.drafts.length === 0 && /not allowed/i.test(r.json.errors[0].error), r.json);
    r = await c2.call("POST", "/import/preview", { mealie: ["plain-bread"] });
    ok("private network: the configured Mealie address still works", r.json.drafts.length === 1, r.json);
  } catch (e) { fails++; console.log("FAIL crashed: " + (e && e.stack || e)); }
  app.kill(); app2.kill(); sv.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? "FAILURES: " + fails : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})();
