// Nutrition lookups against stand-in USDA and Open Food Facts servers, and the shared maths. Usage: node ci/nutrition_test.js
const http = require("http");
let bad = 0;
const chk = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? "PASS " : "FAIL ") + label + (ok ? "" : `  got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)); };
const near = (label, got, want, tol = 0.01) => { const ok = got != null && Math.abs(got - want) <= tol; if (!ok) bad++; console.log((ok ? "PASS " : "FAIL ") + label + (ok ? "" : `  got ${got} want ${want}`)); };
const hits = [];
const U = { g: ["w", 1], kg: ["w", 1000], oz: ["w", 28.3495], ml: ["v", 1], l: ["v", 1000], tsp: ["v", 4.92892], tbsp: ["v", 14.7868], cup: ["v", 236.588], each: ["c", 1] };
const srv = http.createServer((req, res) => {
  hits.push(req.url);
  const j = (s, o) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/fdc/v1/foods/search") {
    if (u.searchParams.get("api_key") === "BAD") return j(403, {});
    if (u.searchParams.get("api_key") === "SLOW") return j(429, {});
    return j(200, { foods: [
      { fdcId: 790018, description: "Wheat flour, white, all-purpose", dataType: "SR Legacy", foodNutrients: [
        { nutrientNumber: "208", unitName: "KCAL", value: 364 }, { nutrientNumber: "203", unitName: "G", value: 10.3 }, { nutrientNumber: "204", unitName: "G", value: 0.98 }, { nutrientNumber: "205", unitName: "G", value: 76.3 },
        { nutrientNumber: "291", unitName: "G", value: 2.7 }, { nutrientNumber: "269", unitName: "G", value: 0.27 }, { nutrientNumber: "606", unitName: "G", value: 0.155 }, { nutrientNumber: "307", unitName: "MG", value: 2 }] },
      { fdcId: 1, description: "Kilojoule only", dataType: "Foundation", foodNutrients: [{ nutrientNumber: "268", unitName: "KJ", value: 418.4 }, { nutrientNumber: "203", unitName: "G", value: 1 }] },
      { fdcId: 2, description: "Nothing useful", dataType: "Foundation", foodNutrients: [] },
      { fdcId: 3, description: "Branded cookie", dataType: "Branded", brandOwner: "ACME", foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 480 }] },
    ] });
  }
  if (u.pathname === "/fdc/v1/food/790018") return j(200, { foodPortions: [{ amount: 1, gramWeight: 125, measureUnit: { name: "cup" }, modifier: "" }, { amount: 1, gramWeight: 7.8, measureUnit: { name: "tbsp" } }, { amount: 1, gramWeight: 30, measureUnit: { name: "undetermined" }, modifier: "slice" }] });
  if (u.pathname === "/fdc/v1/food/5") return j(200, { foodPortions: [{ amount: 1, gramWeight: 50, measureUnit: { name: "undetermined" }, modifier: "large" }] });
  if (u.pathname === "/search") return j(200, { hits: [
    { code: "3017620422003", product_name: "Hazelnut spread", brands: ["xx:Ferrero", "Other"], nutriments: { "energy-kcal_100g": 539, fat_100g: 30.9, "saturated-fat_100g": 10.6, carbohydrates_100g: 57.5, sugars_100g: 56.3, fiber_100g: 0, proteins_100g: 6.3, salt_100g: 0.107 } },
    { code: "2", product_name: "Cola", brands: "Fizz", quantity: "330 ml", nutriments: { energy_100g: 180, sugars_100g: 10.6, carbohydrates_100g: 10.6, sodium_100g: 0.004 } },
    { code: "3", product_name: "No data", nutriments: {} },
  ] });
  j(404, {});
});
srv.listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + srv.address().port;
  process.env.BARCODE_ALLOW_PRIVATE = "true"; process.env.USDA_BASE = base; process.env.OFF_SEARCH_BASE = base;
  const NU = require("../public/nutrition-calc.js");
  const nut = require("../nutrition.js");
  // USDA
  let r = await nut.usdaSearch("flour", { key: "K", limit: 12, branded: false });
  chk("usda: foods without any value are dropped", r.map((x) => x.id), ["790018", "1", "3"]);
  chk("usda: values per 100 g, sodium becomes salt", r[0].nutrition, { kcal: 364, fat: 0.98, sat: 0.16, carb: 76.3, sugar: 0.27, fiber: 2.7, protein: 10.3, salt: 0.01 });
  near("usda: kJ converted to kcal", r[1].nutrition.kcal, 100, 0.01);
  chk("usda: generic data types by default", hits.some((h) => h.includes("dataType=Foundation%2CSR%20Legacy&") || h.endsWith("dataType=Foundation%2CSR%20Legacy")), true);
  r = await nut.usdaSearch("cookie", { key: "K", limit: 12, branded: true });
  chk("usda: branded on request", [hits.some((h) => h.includes("Branded")), r.some((x) => x.brand === "ACME")], [true, true]);
  let err = null; try { await nut.usdaSearch("x", { key: "BAD", limit: 5 }) } catch (e) { err = e.message } chk("usda: refused key", err, "USDA refused the API key.");
  err = null; try { await nut.usdaSearch("x", { key: "SLOW", limit: 5 }) } catch (e) { err = e.message } chk("usda: limit reached", err.startsWith("USDA limit reached"), true);
  let d = await nut.usdaDetail("790018", { key: "K" });
  near("usda detail: grams per ml from a cup", d.gml, 125 / 236.588, 0.0006);
  near("usda detail: grams per piece from a slice", d.ge, 30, 0.01);
  d = await nut.usdaDetail("5", { key: "K" }); chk("usda detail: a large one is a piece", [d.gml, d.ge], [null, 50]);
  // Open Food Facts
  r = await nut.offSearch("spread", { limit: 12 });
  chk("off: products without nutrition dropped", r.map((x) => x.name), ["Hazelnut spread", "Cola"]);
  chk("off: values and first brand", [r[0].brand, r[0].nutrition.kcal, r[0].nutrition.sat, r[0].nutrition.salt], ["Ferrero", 539, 10.6, 0.11]);
  near("off: kJ to kcal", r[1].nutrition.kcal, 43, 0.05); near("off: sodium to salt", r[1].nutrition.salt, 0.01, 0.001);
  chk("off: a liquid is taken as 1 g per ml", r[1].gml, 1);
  // maths
  const flour = { kcal: 364, fat: 1, sat: 0.2, carb: 76, sugar: 0.3, fiber: 2.7, protein: 10, salt: 0.01, gml: 0.53, ge: null };
  const milk = { kcal: 46, fat: 1.5, carb: 4.8, sugar: 4.8, protein: 3.4, salt: 0.1, gml: 1.03 };
  const egg = { kcal: 143, fat: 9.5, sat: 3.1, carb: 0.7, protein: 12.6, ge: 50 };
  let l = NU.line(200, "g", flour, U); near("200 g flour = 728 kcal", l.v.kcal, 728);
  l = NU.line(1, "cup", flour, U); near("1 cup flour with density", l.g, 236.588 * 0.53, 0.01);
  chk("volume without density is flagged", NU.line(1, "cup", egg, U).why, "density");
  chk("each without grams per piece is flagged", NU.line(1, "each", flour, U).why, "piece");
  chk("no data is flagged", NU.line(100, "g", {}, U).why, "data");
  near("2 eggs = 100 g", NU.line(2, "each", egg, U).g, 100);
  const book = { flour, milk, egg };
  const rec = [{ n: "Flour", q: "200", u: "g" }, { n: "Milk", q: "250", u: "ml" }, { n: "Egg", q: "2", u: "each" }, { n: "Mystery", q: "1", u: "g" }, { n: "Salt", q: "1,5", u: "tsp" }];
  const resolve = (n) => book[n.toLowerCase()] || null;
  let a = NU.recipe(rec, resolve, U, 1);
  near("recipe kcal", a.total.kcal, 728 + 250 * 1.03 * 0.46 + 143, 0.05);
  chk("recipe lists what it couldn't count", a.missing.map((m) => m.name + ":" + m.why), ["Mystery:data", "Salt:data"]);
  chk("sat is partial when an ingredient lacks it", [a.partial.sat, a.partial.kcal], [true, undefined]);
  near("factor doubles", NU.recipe(rec, resolve, U, 2).total.kcal, 2 * a.total.kcal, 0.05);
  const m = NU.menu([{ t: "r", rid: "r1", q: "2" }, { t: "i", n: "Egg", q: "1", u: "each" }, { t: "r", rid: "gone", q: "1" }], resolve, (id) => id === "r1" ? { items: rec.slice(0, 3), servings: 4, name: "Batter" } : null, U);
  near("menu: 2 of 4 servings of a recipe plus an egg", m.total.kcal, (728 + 250 * 1.03 * 0.46 + 143) / 4 * 2 + 71.5, 0.05);
  // API shape
  chk("toApi names", Object.keys(NU.toApi({ kcal: 1 })).slice(0, 4), ["per", "energyKcal", "fat", "saturates"]);
  chk("fromApi accepts", NU.fromApi({ energyKcal: 52, fat: 0.2, gramsPerMl: 1.1 }).nu, { kcal: 52, fat: 0.2, gml: 1.1 });
  chk("fromApi null clears", NU.fromApi(null), { nu: null });
  chk("fromApi rejects negatives", !!NU.fromApi({ fat: -1 }).error, true);
  chk("fromApi rejects saturates above fat", !!NU.fromApi({ fat: 1, saturates: 2 }).error, true);
  chk("fromApi rejects 400 g of fat per 100 g", !!NU.fromApi({ fat: 400 }).error, true);
  chk("fromApi rejects text", !!NU.fromApi({ fat: "3" }).error, true);
  chk("fromApi: nothing set means no data", NU.fromApi({}).nu, null);
  srv.close();
  console.log(bad ? "FAILED: " + bad : "ALL PASSED"); process.exit(bad ? 1 : 0);
});
