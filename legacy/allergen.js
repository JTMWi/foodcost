"use strict";
/* Allergens and dietary tags per recipe and menu item, rolled up from the ingredients (public/allergen-calc.js has the maths).
   Registered from api.js with the same helpers. Anyone who can read a recipe sees its allergens, cooks included. */
const ALG = require("./public/allergen-calc.js");
module.exports = function register(c) {
  const { route, fail, need, key, getDoc, loadPrices, loadMenu, allRecipes, fixGroups, eff, idParam } = c;
  const resolver = (P) => (name) => eff(P, name) || null;
  const named = (keys) => keys.map((k) => ({ key: k, name: ALG.NAME[k] }));
  const out = (r) => ({ contains: named(r.contains), mayContain: named(r.may), unknownIngredients: r.unknown, dietary: r.diet });
  /* every recipe reachable through sub-recipe lines, by id */
  const reach = async (items) => {
    const got = {}, todo = (items || []).filter((i) => i && i.t === "r").map((i) => i.rid);
    while (todo.length && Object.keys(got).length < 300) {
      const rid = todo.pop(); if (rid in got || !/^[A-Za-z0-9_-]{1,100}$/.test(String(rid)) || String(rid).startsWith("_")) continue;
      const r = await getDoc(rid); got[rid] = r && Array.isArray(r.items) ? r : null;
      if (got[rid]) for (const i of got[rid].items) if (i && i.t === "r") todo.push(i.rid);
    }
    return got;
  };

  route("GET", "/allergens", async ({ me }) => {
    need("read", "recipe", me, "read allergens");
    return { status: 200, body: { allergens: ALG.LIST.map(([k, n]) => ({ key: k, name: n })), dietary: ALG.DIETS.map(([k, n]) => ({ key: k, name: n })) } };
  });
  route("GET", "/recipes/{id}/allergens", async ({ me, params }) => {
    need("read", "recipe", me, "read allergens");
    const id = idParam(params[0]); if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || id.startsWith("_")) throw fail(404, "Recipe not found.");
    const d = await getDoc(id); if (!d || !Array.isArray(d.items)) throw fail(404, "Recipe not found.");
    const P = await loadPrices(); fixGroups(P); const rc = await reach(d.items);
    return { status: 200, body: { recipeId: id, name: d.name || "", ...out(ALG.recipe(d.items, resolver(P), (rid) => rc[rid] || null, [id])) } };
  });
  route("GET", "/menu-items/{id}/allergens", async ({ me, params }) => {
    need("read", "menu", me, "read menu items");
    const M = await loadMenu(), id = idParam(params[0]), m = M.list[id]; if (!m) throw fail(404, "Menu item not found.");
    const P = await loadPrices(); fixGroups(P);
    const rc = {}; for (const comp of m.items || []) if (comp.t === "r") Object.assign(rc, await reach([{ t: "r", rid: comp.rid }]), { [comp.rid]: await getDoc(comp.rid) });
    return { status: 200, body: { menuItemId: id, name: m.name || "", ...out(ALG.menu(m.items, resolver(P), (rid) => (rc[rid] && Array.isArray(rc[rid].items) ? rc[rid] : null))) } };
  });
  /* the allergen sheet: every menu item or recipe, optionally only those free from some allergens */
  route("GET", "/allergens/sheet", async ({ me, q }) => {
    const of = q.get("of") || "menu";
    if (!["menu", "recipes"].includes(of)) throw fail(400, "of must be menu or recipes.");
    need("read", of === "menu" ? "menu" : "recipe", me, of === "menu" ? "read menu items" : "read recipes");
    const free = (q.get("freeFrom") || "").split(",").map((s) => s.trim()).filter(Boolean), diet = q.get("diet") || "";
    for (const f of free) if (!ALG.LIST.some((x) => x[0] === f)) throw fail(400, `freeFrom: "${f}" is not a known allergen.`);
    if (diet && !ALG.DIETS.some((x) => x[0] === diet)) throw fail(400, "diet must be vegetarian or vegan.");
    const P = await loadPrices(); fixGroups(P);
    const recs = await allRecipes(), byId = Object.fromEntries(recs.map((r) => [r.id, r])), recipeOf = (rid) => byId[rid] || null, res = resolver(P);
    const rows = of === "menu" ? Object.values((await loadMenu()).list).map((m) => ({ id: m.id, name: m.name || "", r: ALG.menu(m.items, res, recipeOf) }))
      : recs.map((r) => ({ id: r.id, name: r.name || "", r: ALG.recipe(r.items, res, recipeOf, [r.id]) }));
    rows.sort((x, y) => String(x.name).localeCompare(String(y.name)));
    let hidden = 0;
    const data = rows.filter((x) => {
      if (!free.length && !diet) return true;
      if (x.r.unknown.length && !(diet && x.r.diet[diet] === false)) { if (free.length || diet) hidden++; return false; }
      if (free.some((f) => x.r.contains.includes(f) || x.r.may.includes(f))) return false;
      if (diet && x.r.diet[diet] !== true) return false;
      return true;
    }).map((x) => ({ id: x.id, name: x.name, ...out(x.r) }));
    return { status: 200, body: { of, freeFrom: free, diet: diet || null, data, hiddenBecauseIngredientDataIsMissing: hidden } };
  });
};
