/* Allergens and dietary tags: the one copy of the maths, loaded by the page (global ALG) and require()d by the server.
   A price item carries al (contains), am (may contain) and dt (dietary tags) as lists of keys. al present, even empty, means "reviewed";
   without al the ingredient is unknown, and unknown is never reported as free. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(); else root.ALG = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const LIST = [["gluten", "Cereals containing gluten"], ["crustaceans", "Crustaceans"], ["eggs", "Eggs"], ["fish", "Fish"], ["peanuts", "Peanuts"], ["soy", "Soybeans"], ["milk", "Milk"],
    ["nuts", "Tree nuts"], ["celery", "Celery"], ["mustard", "Mustard"], ["sesame", "Sesame"], ["sulphites", "Sulphur dioxide and sulphites"], ["lupin", "Lupin"], ["molluscs", "Molluscs"]];
  const DIETS = [["vegetarian", "Vegetarian"], ["vegan", "Vegan"]];
  const AK = LIST.map((x) => x[0]), DK = DIETS.map((x) => x[0]);
  const NAME = Object.fromEntries(LIST.concat(DIETS));
  const has = (b) => !!b && Array.isArray(b.al);
  const only = (v, keys) => (Array.isArray(v) ? keys.filter((k) => v.includes(k)) : []);   // known keys only, in the fixed order
  const blank = () => ({ contains: new Set(), may: new Set(), unknown: new Set(), lines: 0, no: { vegetarian: false, vegan: false } });
  function addIng(acc, name, b) {
    acc.lines++;
    if (!has(b)) { acc.unknown.add(name); return; }
    only(b.al, AK).forEach((k) => acc.contains.add(k)); only(b.am, AK).forEach((k) => acc.may.add(k));
    const dt = only(b.dt, DK), vegan = dt.includes("vegan"), veg = vegan || dt.includes("vegetarian");
    if (!veg) acc.no.vegetarian = true; if (!vegan) acc.no.vegan = true;
  }
  function walk(acc, items, resolve, recipeOf, stack) {
    for (const it of items || []) {
      if (!it) continue;
      if (it.t === "r") {
        const sub = recipeOf && it.rid && !stack.includes(it.rid) ? recipeOf(it.rid) : null;
        if (!sub) { acc.unknown.add(String(it.n || "recipe")); acc.lines++; continue; }
        walk(acc, sub.items, resolve, recipeOf, [...stack, it.rid]); continue;
      }
      const name = String(it.n || "").trim(); if (!name) continue;
      addIng(acc, name, resolve(name));
    }
  }
  function finish(acc) {
    const contains = AK.filter((k) => acc.contains.has(k)), may = AK.filter((k) => acc.may.has(k) && !acc.contains.has(k)), unknown = [...acc.unknown];
    const diet = {}; DK.forEach((d) => { diet[d] = acc.no[d] ? false : acc.lines === 0 || unknown.length ? null : true; });
    return { contains, may, unknown, diet };
  }
  /* items: recipe lines; resolve(name) -> price item or null; recipeOf(id) -> recipe or null; stack: ids already open */
  function recipe(items, resolve, recipeOf, stack) { const acc = blank(); walk(acc, items, resolve, recipeOf, stack || []); return finish(acc); }
  /* menu components [{t:"i"|"r", n, rid}] */
  function menu(comps, resolve, recipeOf) {
    const acc = blank();
    for (const c of comps || []) {
      if (!c) continue;
      if (c.t === "r") { const r = recipeOf && recipeOf(c.rid); if (!r) { acc.unknown.add(String(c.n || "recipe")); acc.lines++; } else walk(acc, r.items, resolve, recipeOf, [c.rid]); }
      else { const n = String(c.n || "").trim(); if (n) addIng(acc, n, resolve(n)); }
    }
    return finish(acc);
  }
  /* stored -> API object (null when not reviewed), and back: { al, am, dt } or { error } */
  function toApi(b) { return has(b) ? { contains: only(b.al, AK), mayContain: only(b.am, AK), dietary: only(b.dt, DK) } : null; }
  function fromApi(o) {
    if (o === null) return { clear: true };
    if (!o || typeof o !== "object" || Array.isArray(o)) return { error: "allergens must be an object or null." };
    const out = {};
    for (const [f, keys, name] of [["contains", AK, "allergen"], ["mayContain", AK, "allergen"], ["dietary", DK, "dietary tag"]]) {
      const v = o[f] === undefined ? [] : o[f];
      if (!Array.isArray(v)) return { error: `allergens.${f} must be a list.` };
      for (const x of v) if (typeof x !== "string" || !keys.includes(x)) return { error: `allergens.${f}: "${x}" is not a known ${name}. Use: ${keys.join(", ")}.` };
      out[f] = keys.filter((k) => v.includes(k));
    }
    out.mayContain = out.mayContain.filter((k) => !out.contains.includes(k));
    if (out.dietary.includes("vegan") && !out.dietary.includes("vegetarian")) out.dietary = DK.filter((k) => k === "vegetarian" || out.dietary.includes(k));
    return { al: out.contains, am: out.mayContain, dt: out.dietary };
  }
  return { LIST, DIETS, NAME, has, recipe, menu, toApi, fromApi };
});
