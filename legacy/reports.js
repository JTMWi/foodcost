"use strict";
/* Cost reports: one row per recipe or menu item with cost, margin and allergens, as JSON or CSV.
   Registered from api.js with the same helpers; the costs come from recipeTotals/menuCost (no second copy of the maths)
   and the allergens from public/allergen-calc.js. Cooks never see costs, so they get nothing here. */
const ALG = require("./public/allergen-calc.js");
module.exports = function register(c) {
  const { SEC, route, fail, need, needCosts, r4, loadPrices, loadMenu, allRecipes, fixGroups, recipeTotals, menuCost, eff } = c;
  const cell = (v, semi) => {
    if (v == null) return "";
    if (typeof v === "boolean") return v ? "yes" : "no";
    let s = typeof v === "number" ? String(v) : String(v);
    if (typeof v === "number" && semi) s = s.replace(".", ",");
    /* a text cell that starts like a formula would run in Excel */
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return (semi ? /[";\r\n]/ : /[",\r\n]/).test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const toCsv = (cols, rows, semi) => "﻿" + [cols.map((x) => cell(x[1], semi)).join(semi ? ";" : ",")]
    .concat(rows.map((r) => cols.map((x) => cell(r[x[0]], semi)).join(semi ? ";" : ","))).join("\r\n") + "\r\n";
  const names = (keys) => keys.map((k) => ALG.NAME[k]).join(", ");
  const tag = (r) => ({ contains: names(r.contains), mayContain: names(r.may), unknownIngredients: r.unknown.length, vegetarian: r.diet.vegetarian === true ? "yes" : r.diet.vegetarian === false ? "no" : "unknown", vegan: r.diet.vegan === true ? "yes" : r.diet.vegan === false ? "no" : "unknown" });
  const ALCOLS = [["contains", "Contains"], ["mayContain", "May contain"], ["unknownIngredients", "Ingredients without allergen data"], ["vegetarian", "Vegetarian"], ["vegan", "Vegan"]];
  const COLS = {
    recipes: [["name", "Recipe"], ["servings", "Servings"], ["totalCost", "Total cost"], ["costPerServing", "Cost per serving"], ["incomplete", "Incomplete (missing prices)"], ...ALCOLS],
    menu: [["name", "Menu item"], ["category", "Category"], ["netPrice", "Net price"], ["grossPrice", "Gross price"], ["vatPercent", "VAT %"], ["totalCost", "Cost"], ["foodCostPercent", "Food cost %"], ["margin", "Margin"], ["targetPercent", "Target food cost %"], ["suggestedNetPrice", "Suggested net price"], ["meetsTarget", "Meets target"], ["incomplete", "Incomplete (missing prices)"], ...ALCOLS],
  };
  route("GET", "/reports/costs", async ({ me, q, res }) => {
    const of = q.get("of") || "recipes", fmt = q.get("format") || "json", semi = q.get("sep") === "semi";
    if (!["recipes", "menu"].includes(of)) throw fail(400, "of must be recipes or menu.");
    if (!["json", "csv"].includes(fmt)) throw fail(400, "format must be json or csv.");
    need("read", of === "menu" ? "menu" : "recipe", me, of === "menu" ? "read menu items" : "read recipes");
    needCosts(me);
    const P = await loadPrices(); fixGroups(P);
    const recs = await allRecipes(), byId = Object.fromEntries(recs.map((r) => [r.id, r])), recipeOf = (rid) => byId[rid] || null, rs = (n) => eff(P, n) || null;
    let rows;
    if (of === "recipes") {
      rows = recs.map((r) => {
        const t = recipeTotals(P, r);
        return { id: r.id, name: r.name || "", servings: Number(r.servings) > 0 ? Number(r.servings) : null, totalCost: t.total ? r4(t.total) : null, costPerServing: t.per != null && t.total ? r4(t.per) : null, incomplete: !!t.bad, ...tag(ALG.recipe(r.items, rs, recipeOf, [r.id])) };
      });
    } else {
      const M = await loadMenu();
      rows = Object.values(M.list).map((m) => {
        const k = menuCost(P, m, M, recs);
        return { id: m.id, name: m.name || "", category: m.cat || "", netPrice: k.netPrice, grossPrice: k.grossPrice, vatPercent: k.vatPercent, totalCost: k.totalCost, foodCostPercent: k.foodCostPercent, margin: k.margin, targetPercent: k.targetPercent, suggestedNetPrice: k.suggestedNetPrice, meetsTarget: k.meetsTarget, incomplete: k.incomplete, ...tag(ALG.menu(m.items, rs, recipeOf)) };
      });
    }
    rows.sort((x, y) => String(x.name).localeCompare(String(y.name)));
    if (fmt === "json") return { status: 200, body: { of, generatedAt: new Date().toISOString(), count: rows.length, data: rows } };
    const body = Buffer.from(toCsv(COLS[of], rows, semi), "utf8");
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Length": body.length, "Content-Disposition": `attachment; filename="${of === "menu" ? "menu-costs" : "recipe-costs"}-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "private, no-store", ...SEC });
    res.end(body);
    return { handled: true };
  });
};
