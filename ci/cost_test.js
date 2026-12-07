"use strict";
/* The shared costing code (public/cost-calc.js) against hand-computed values, and a guard that nobody copies it again. No server needed. */
const fs = require("fs"), path = require("path");
const C = require("../public/cost-calc.js");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x) : "")); } };
const near = (a, b) => Math.abs(a - b) < 1e-9;
const P = { book: { flour: { price: 30, pq: 25, pu: "kg" }, butter: { price: 4.2, pq: 1, pu: "kg" }, "tomato roma": { price: 2, pq: 1, pu: "kg", gp: "g1" }, "tomato cherry": { price: 5, pq: 1, pu: "kg", gp: "g1" }, eggs: { price: 3, pq: 12, pu: "each" }, milk: { price: 1, pq: 1, pu: "l" } },
  groups: { g1: { n: "Tomato", def: "tomato roma" } }, gidx: { tomato: "g1" } };
ok("price per kg: 30 per 25 kg is 1.20", near(C.ppu(P.book.flour).v, 1.2) && C.ppu(P.book.flour).per === "kg");
ok("price per piece: 3 per 12 is 0.25", near(C.ppu(P.book.eggs).v, 0.25) && C.ppu(P.book.eggs).per === "each");
ok("500 g flour costs 0.60", near(C.lineCost(P, "Flour", 500, "g").cost, 0.6));
ok("2 cups of milk (236.588 ml each) costs 0.473176", near(C.lineCost(P, "Milk", 2, "cup").cost, 0.473176));
ok("a group name is costed with its default item (800 g Tomato = 1.60)", near(C.lineCost(P, "Tomato", 800, "g").cost, 1.6));
ok("a named item keeps its own price (800 g Tomato Cherry = 4.00)", near(C.lineCost(P, "Tomato Cherry", 800, "g").cost, 4));
ok("weight against a piece price: units differ", C.lineCost(P, "Eggs", 100, "g").note === "units differ");
ok("unknown ingredient: no price", C.lineCost(P, "Saffron", 1, "g").note === "no price");
ok("no quantity: no quantity", C.lineCost(P, "Flour", 0, "g").note === "no quantity");
const rec = { servings: "4", items: [{ n: "Flour", q: "500", u: "g" }, { n: "Butter", q: "100", u: "g" }, { n: "Tomato", q: "800", u: "g" }, { n: "Saffron", q: "1", u: "g", price: 10, pq: 100, pu: "g" }] };
const t = C.recipeTotals(P, rec, null);
ok("recipe total 0.60 + 0.42 + 1.60 = 2.62, one line unpriced", near(t.total, 2.62) && t.bad === 1 && near(t.per, 0.655), t);
const tf = C.recipeTotals(P, rec, { fallback: true });
ok("with the page's fallback the saved line price counts (1 g at 10 per 100 g = 0.10)", near(tf.total, 2.72) && tf.bad === 0, tf);
const rs = [{ id: "r1", name: "Bread", servings: "4", items: rec.items.slice(0, 2) }];
ok("menu component: 2 portions of a recipe at 0.255 = 0.51", near(C.compCost(P, { t: "r", rid: "r1", q: "2" }, rs, null).v, 0.51));
ok("menu component: an ingredient line", near(C.compCost(P, { t: "i", n: "Butter", q: "50", u: "g" }, rs, null).v, 0.21));
ok("menu component: missing recipe", C.compCost(P, { t: "r", rid: "zz", q: 1 }, rs, null).note === "recipe missing");
// guard: no second copy of the units table or the cost formulas
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8"), api = fs.readFileSync(path.join(root, "api.js"), "utf8");
ok("index.html has no copy of the units table", !/tsp:\["v",4\.92892\]/.test(html));
ok("api.js has no copy of the units table", !/tsp: \["v", 4\.92892\]/.test(api));
ok("only cost-calc.js holds the unit factors", fs.readdirSync(root).concat(fs.readdirSync(path.join(root, "public")).map((f) => "public/" + f)).filter((f) => /\.js$/.test(f) && !/cost-calc/.test(f)).every((f) => !/4\.92892/.test(fs.readFileSync(path.join(root, f), "utf8"))));
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
