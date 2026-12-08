/* Nutrition: values per ingredient (Price list), looked up in USDA FoodData Central and Open Food Facts;
   totals for recipes and menu items. Uses nutrition-calc.js (NU) and the page's helpers. */
"use strict";
const NUI = { k: null, draft: {}, q: "", src: null, srcSel: "all", cfg: null, branded: false, res: null, busy: false, msg: "", bad: false, set: null };
const nuCanEdit = () => me && ["admin", "manager"].includes(me.role);
const nuFmt = (k, v) => v == null ? "–" : (k === "kcal" ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
const nuUnit = f => f[2];
function nuMsg(t, bad) { NUI.msg = t; NUI.bad = !!bad; const m = document.getElementById("numsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }

/* ---------- the editor in the Price list ---------- */
function nuOpen(k) {
  const b = book[k]; if (!b) return;
  NUI.k = k; NUI.res = null; NUI.msg = ""; NUI.q = b.n;
  const nu = b.nu || {};
  NUI.draft = {}; NU.KEYS.concat(["gml", "ge"]).forEach(x => { NUI.draft[x] = NU.isNum(nu[x]) ? String(nu[x]) : "" });
  NUI.src = nu.src || null;
  renderNP();
  const el = document.getElementById("np"); if (el) el.scrollIntoView({ block: "nearest" });
}
function renderNP() {
  const el = document.getElementById("np"); if (!el) return;
  const k = NUI.k, b = k && book[k];
  if (!b || !nuCanEdit()) { el.innerHTML = ""; return }
  const d = NUI.draft, res = NUI.res;
  const fields = NU.FIELDS.map(f => `<label>${esc(f[1])} (${nuUnit(f)})<input data-nuf="${f[0]}" inputmode="decimal" value="${esc(d[f[0]])}"></label>`).join("");
  el.innerHTML = `<div class="nup"><h3>Nutrition of ${esc(b.n)}</h3>
<div class="note" style="margin-top:0">Values per 100 g. Search a database below to fill them in, or type them from the package. Check them before saving.</div>
<div class="nugrid">${fields}</div>
<div class="nugrid" style="margin-top:8px"><label>Grams per ml<input data-nuf="gml" inputmode="decimal" value="${esc(d.gml)}" placeholder="e.g. 1 for water"></label><label>Grams per piece<input data-nuf="ge" inputmode="decimal" value="${esc(d.ge)}" placeholder="e.g. 60 for an egg"></label></div>
<div class="note">Grams per ml lets recipes that use cups, spoons or litres of this ingredient count. Grams per piece does the same for “each”. Without them those lines are left out of the totals.</div>
${NUI.src ? `<div class="note">Source: ${esc(NUI.src.n || "")} (${esc(NUI.src.db === "usda" ? "USDA FoodData Central" : NUI.src.db === "off" ? "Open Food Facts" : NUI.src.db || "entered by hand")})</div>` : ""}
<div class="row"><button id="nusave" class="pri">Save</button><button id="nuclear" class="del">Remove nutrition</button><button id="nuclose">Close</button></div>
<h3 style="margin-top:12px">Look it up</h3>
<div class="row"><label style="flex:1 1 200px">Search<input id="nuq" value="${esc(NUI.q)}" placeholder="e.g. wheat flour"></label>
<label>Database<select id="nusrc"><option value="all">Both</option><option value="usda">USDA FoodData Central</option><option value="off">Open Food Facts (Europe)</option></select></label>
<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nubr"${NUI.branded ? " checked" : ""}>Include USDA branded foods</label>
<button id="nugo">${NUI.busy ? "Searching…" : "Search"}</button></div>
<div id="numsg" class="${NUI.bad ? "warn" : "note"}">${esc(NUI.msg)}</div>
<div id="nures">${res ? nuResults(res) : ""}</div>${nuSettings()}</div>`;
  const sel = document.getElementById("nusrc"); if (sel) sel.value = NUI.srcSel || "all";
}
function nuResults(res) {
  if (!res.data.length && !res.errors.length) return `<div class="note">Nothing found. Try another word, or the other database.</div>`;
  const rows = res.data.map((r, i) => {
    const n = r.nutrition;
    return `<div class="nres"><div class="m"><b>${esc(r.name)}</b>${r.brand ? " · " + esc(r.brand) : ""}<small>${r.source === "usda" ? "USDA" : "Open Food Facts"} · ${esc(r.type)} · per 100 g: ${nuFmt("kcal", n.kcal)} kcal, fat ${nuFmt("fat", n.fat)} g, carbs ${nuFmt("carb", n.carb)} g, protein ${nuFmt("protein", n.protein)} g, salt ${nuFmt("salt", n.salt)} g</small></div><button data-nuuse="${i}">Use</button></div>`;
  }).join("");
  const errs = res.errors.map(e => `<div class="warn">${e.source === "usda" ? "USDA" : "Open Food Facts"}: ${esc(e.error)}</div>`).join("");
  return errs + rows;
}
async function nuSearch() {
  const q = (document.getElementById("nuq") || {}).value || "", src = (document.getElementById("nusrc") || {}).value || "all", br = !!(document.getElementById("nubr") || {}).checked;
  NUI.q = q; NUI.srcSel = src; NUI.branded = br;
  if (q.trim().length < 2) { nuMsg("Type at least 2 letters.", true); return }
  NUI.busy = true; NUI.res = null; nuMsg(""); renderNP();
  try { NUI.res = await api("GET", "/api/v1/nutrition/search?q=" + encodeURIComponent(q.trim()) + "&source=" + src + (br ? "&branded=true" : "")) }
  catch (e) { nuMsg(e.message, true) }
  NUI.busy = false; renderNP();
}
async function nuUse(i) {
  const r = NUI.res && NUI.res.data[i]; if (!r) return;
  NU.KEYS.forEach(x => { NUI.draft[x] = r.nutrition[x] == null ? "" : String(r.nutrition[x]) });
  if (r.gml) NUI.draft.gml = String(r.gml);
  NUI.src = { n: r.name, db: r.source, id: r.id };
  let extra = "";
  if (r.source === "usda") {
    try { const dt = await api("GET", "/api/v1/nutrition/detail?source=usda&id=" + encodeURIComponent(r.id)); if (dt.gml) NUI.draft.gml = String(dt.gml); if (dt.ge) NUI.draft.ge = String(dt.ge); extra = dt.note ? " USDA also lists " + dt.note + "." : "" } catch (e) { }
  }
  renderNP(); nuMsg("Filled in from “" + r.name + "”." + extra + " Check the values, then Save.");
}
function nuSave() {
  const k = NUI.k, b = book[k]; if (!b) return;
  const nu = {}, d = NUI.draft;
  for (const x of NU.KEYS.concat(["gml", "ge"])) {
    const raw = String(d[x] == null ? "" : d[x]).trim().replace(",", ".");
    if (!raw) continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) { nuMsg("“" + raw + "” isn’t a number of 0 or more.", true); return }
    if ((x === "gml" || x === "ge") && v === 0) { nuMsg("Grams per ml and per piece must be above 0, or empty.", true); return }
    if (x === "gml" && v > 25) { nuMsg("Grams per ml is too high. Water is 1.", true); return }
    if (x !== "gml" && x !== "ge" && (x === "kcal" ? v > 1000 : v > 100)) { nuMsg("Values are per 100 g, so " + x + " can’t be " + v + ".", true); return }
    nu[x] = v;
  }
  if (nu.sat != null && nu.fat != null && nu.sat > nu.fat + 0.05) { nuMsg("Saturates can’t be more than fat.", true); return }
  if (nu.sugar != null && nu.carb != null && nu.sugar > nu.carb + 0.05) { nuMsg("Sugars can’t be more than carbohydrate.", true); return }
  if (!NU.has(nu)) { delete b.nu } else { if (NUI.src) nu.src = NUI.src; b.nu = nu }
  saveBook(); NUI.k = null; renderPB();
}
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset && t.dataset.nuf) NUI.draft[t.dataset.nuf] = t.value;
  else if (t.id === "nuq") NUI.q = t.value;
});
document.addEventListener("keydown", e => { if (e.target.id === "nuq" && e.key === "Enter") { e.preventDefault(); nuSearch() } });
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.nk != null) { NUI.k === b.dataset.nk ? (NUI.k = null, renderNP()) : nuOpen(b.dataset.nk); return }
  if (b.id === "nugo") nuSearch();
  else if (b.dataset.nuuse != null) nuUse(Number(b.dataset.nuuse));
  else if (b.id === "nusave") nuSave();
  else if (b.id === "nuclose") { NUI.k = null; renderNP() }
  else if (b.id === "nuclear") { const k = NUI.k; if (book[k]) { delete book[k].nu; saveBook() } NUI.k = null; renderPB() }
});

/* ---------- totals in a recipe ---------- */
const nuResolve = name => { const b = eff(name); return b && b.nu ? b.nu : null };
function nuTable(acc, cols) {
  const rows = NU.FIELDS.map(f => {
    const k = f[0], star = acc.partial[k] ? "*" : "";
    return `<tr class="${f[3] === 1 && (k === "sat" || k === "sugar") ? "sub" : ""}"><td>${esc(f[1])}</td>${cols.map(c => `<td class="n">${acc.total[k] == null ? "–" : nuFmt(k, c.mul * acc.total[k]) + star} ${acc.total[k] == null ? "" : nuUnit(f)}</td>`).join("")}</tr>`;
  }).join("");
  return `<table class="ntab"><thead><tr><th><span class="sr">Actions</span></th>${cols.map(c => `<th class="n" style="text-align:right">${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
}
function nuNotes(acc) {
  const parts = [];
  if (acc.missing.length) parts.push(`Not counted: ${acc.missing.map(m => esc(m.name) + " (" + esc(m.text) + ")").join(", ")}. ${nuCanEdit() ? "Add them under Price list → 🥗." : ""}`);
  if (Object.keys(acc.partial).length) parts.push("* Some ingredients have no value for this, so it is too low.");
  return parts.length ? `<div class="note">${parts.join("<br>")}</div>` : "";
}
const nuRef = () => {
  const r = cur && cur.ref && cur.ref.perServing; if (!r) return "";
  const parts = NU.FIELDS.filter(f => r[f[0]] != null).map(f => `${esc(f[1])} ${nuFmt(f[0], r[f[0]])} ${nuUnit(f)}`);
  return parts.length ? `<div class="note">Per serving according to ${esc(cur.ref.from || "the source")}: ${parts.join(", ")}. Kept for comparison; the table above is worked out from your ingredients.</div>` : "";
};
function renderNU() {
  const el = document.getElementById("nu"); if (!el || !cur) return;
  const items = (cur.items || []).filter(i => String(i.n || "").trim() && num(i.q) > 0);
  if (!items.length) { el.innerHTML = ""; return }
  const acc = NU.recipe(items, nuResolve, U, factor(), rid => { const r = recipes.find(x => x.id === rid); return r ? { items: r.items, servings: r.servings, name: r.name } : null }, [cur.id]);
  const sv = num(target) > 0 ? num(target) : num(cur.servings) > 0 ? num(cur.servings) : 1;
  if (!acc.used) { el.innerHTML = `<h3 class="sec">Nutrition</h3><div class="note" style="margin-top:0">No ingredient here has nutrition values yet.${nuCanEdit() ? " Add them under Price list → 🥗, searching USDA FoodData Central or Open Food Facts." : ""}</div>${nuRef()}`; return }
  el.innerHTML = `<h3 class="sec">Nutrition</h3>${nuTable(acc, [{ label: "Per serving", mul: 1 / sv }, { label: "Whole recipe (" + fmt(sv) + " servings)", mul: 1 }])}${nuNotes(acc)}${nuRef()}`;
}

/* ---------- totals in a menu item ---------- */
function renderMNU() {
  const el = document.getElementById("mnu"); if (!el) return;
  const m = menu[mcur]; if (!m) { el.innerHTML = ""; return }
  const comps = (m.items || []).filter(c => num(c.q) > 0 && (c.t === "r" ? c.rid : String(c.n || "").trim()));
  if (!comps.length) { el.innerHTML = ""; return }
  const acc = NU.menu(comps, nuResolve, rid => { const r = recipes.find(x => x.id === rid); return r ? { items: r.items, servings: r.servings, name: r.name } : null }, U);
  if (!acc.used) { el.innerHTML = `<h3 class="sec">Nutrition per portion</h3><div class="note" style="margin-top:0">No ingredient has nutrition values yet.</div>`; return }
  el.innerHTML = `<h3 class="sec">Nutrition per portion</h3>${nuTable(acc, [{ label: "Per portion", mul: 1 }])}${nuNotes(acc)}`;
}

/* ---------- database settings (admin) ---------- */
function nuSettings() {
  if (!me || me.role !== "admin") return "";
  const c = NUI.cfg;
  if (!c) { nuLoadCfg(); return ""; }
  return `<details style="margin-top:10px"><summary>Database settings</summary>
<div class="row"><label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nuuon"${c.usda.enabled ? " checked" : ""}>USDA FoodData Central</label>
<label>USDA API key<input id="nukey" value="${esc(c.usda.key)}" autocomplete="off" placeholder="${c.usda.usingDemoKey ? "using the shared DEMO_KEY" : ""}"></label>
<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="nuoon"${c.off.enabled ? " checked" : ""}>Open Food Facts</label>
<button id="nucfg">Save</button><button data-nutest="usda">Test USDA</button><button data-nutest="off">Test Open Food Facts</button></div><div class="note" id="nutres" role="status"></div>
<div class="note">${c.usda.usingDemoKey ? "No personal key is set, so USDA's shared DEMO_KEY is used. It allows only about 30 searches an hour. " : ""}A personal key is free: <a href="https://fdc.nal.usda.gov/api-key-signup" target="_blank" rel="noopener noreferrer">fdc.nal.usda.gov/api-key-signup</a>. You can also set USDA_API_KEY on the server. Open Food Facts needs no key.</div></details>`;
}
async function nuLoadCfg() { try { NUI.cfg = await api("GET", "/api/v1/nutrition/settings"); renderNP() } catch (e) { NUI.cfg = { usda: { enabled: true, key: "", usingDemoKey: true }, off: { enabled: true } }; } }
document.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || b.id !== "nucfg") return;
  try { NUI.cfg = await api("PUT", "/api/v1/nutrition/settings", { usda: { enabled: document.getElementById("nuuon").checked, key: document.getElementById("nukey").value.trim() }, off: { enabled: document.getElementById("nuoon").checked } }); renderNP(); nuMsg("Saved.") }
  catch (x) { nuMsg(x.message, true) }
});

document.addEventListener("click", async e => {
  const b = e.target.closest("button[data-nutest]"); if (!b) return;
  const out = document.getElementById("nutres"); out.textContent = "Testing…";
  try {
    const body = { source: b.dataset.nutest }; if (body.source === "usda") body.key = document.getElementById("nukey").value.trim();
    const r = await api("POST", "/api/v1/nutrition/test", body);
    out.textContent = r.ok ? `${b.dataset.nutest === "usda" ? "USDA" : "Open Food Facts"} answered in ${r.ms} ms.${r.note ? " " + r.note : ""}` : `${b.dataset.nutest === "usda" ? "USDA" : "Open Food Facts"} failed after ${r.ms} ms: ${r.error}`;
  } catch (x) { out.textContent = x.message }
});
