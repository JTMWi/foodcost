/* Allergens and dietary tags: the editor in the Price list, the panels in the recipe and menu editors, and the allergen sheet
   (Menu tab). Uses allergen-calc.js (ALG) and the page's helpers. Server side: allergen.js. */
"use strict";
const AUI = { k: null, d: {}, diet: new Set(), msg: "", bad: false, sheet: { open: false, of: "menu", free: new Set(), diet: "" } };
const alCan = () => me && ["admin", "manager"].includes(me.role);
const alRes = () => name => eff(name) || null;
const alRecipeOf = rid => recipes.find(r => r.id === rid) || null;
const alChips = (keys, cls) => keys.map(k => `<span class="alc ${cls || ""}">${esc(ALG.NAME[k])}</span>`).join("");
const alDiet = d => ALG.DIETS.map(([k, n]) => d[k] === true ? `<span class="alc ok">${esc(n)}</span>` : d[k] === null ? `<span class="alc mute">${esc(n)}: unknown</span>` : "").join("");
function alMsg(t, bad) { AUI.msg = t; AUI.bad = !!bad; const m = document.getElementById("almsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }

/* ---------- the editor in the Price list ---------- */
function alOpen(k) {
  const b = book[k]; if (!b) return;
  AUI.k = k; AUI.msg = ""; AUI.d = {};
  ALG.LIST.forEach(([a]) => { AUI.d[a] = ALG.has(b) && b.al.includes(a) ? "c" : ALG.has(b) && (b.am || []).includes(a) ? "m" : "" });
  AUI.diet = new Set(ALG.has(b) ? (b.dt || []) : []);
  renderAP();
  const el = document.getElementById("ap"); if (el) el.scrollIntoView({ block: "nearest" });
}
function renderAP() {
  const el = document.getElementById("ap"); if (!el) return;
  const k = AUI.k, b = k && book[k];
  if (!b) { el.innerHTML = ""; return }
  const can = alCan(), dis = can ? "" : " disabled";
  const rows = ALG.LIST.map(([a, n]) => `<label>${esc(n)}<select data-alf="${a}"${dis}><option value=""${AUI.d[a] === "" ? " selected" : ""}>Not in it</option><option value="c"${AUI.d[a] === "c" ? " selected" : ""}>Contains</option><option value="m"${AUI.d[a] === "m" ? " selected" : ""}>May contain traces</option></select></label>`).join("");
  el.innerHTML = `<div class="nup"><h3>Allergens of ${esc(b.n)}</h3>
<div class="note" style="margin-top:0">${ALG.has(b) ? "Reviewed." : "Not reviewed yet: recipes using this ingredient show it as unknown, never as free."} Save with everything set to “Not in it” to record that it has none of the 14.</div>
<div class="nugrid">${rows}</div>
<div class="row" style="margin-top:8px"><label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-aldt="vegetarian"${AUI.diet.has("vegetarian") || AUI.diet.has("vegan") ? " checked" : ""}${dis}>Vegetarian</label>
<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-aldt="vegan"${AUI.diet.has("vegan") ? " checked" : ""}${dis}>Vegan</label></div>
${can ? `<div class="row"><button id="alsave" class="pri">Save as reviewed</button><button id="alclear" class="del">Mark as not reviewed</button><button id="alclose">Close</button></div>` : `<div class="row"><button id="alclose">Close</button></div>`}
<div id="almsg" class="${AUI.bad ? "warn" : "note"}" role="status">${esc(AUI.msg)}</div></div>`;
}
document.addEventListener("change", e => {
  const t = e.target;
  if (t.dataset.alf) AUI.d[t.dataset.alf] = t.value;
  else if (t.dataset.aldt) {
    if (t.checked) { AUI.diet.add(t.dataset.aldt); if (t.dataset.aldt === "vegan") AUI.diet.add("vegetarian") } else { AUI.diet.delete(t.dataset.aldt); if (t.dataset.aldt === "vegetarian") AUI.diet.delete("vegan") }
    renderAP();
  }
});
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.ak != null) { AUI.k === b.dataset.ak ? (AUI.k = null, renderAP()) : alOpen(b.dataset.ak); return }
  if (b.id === "alclose") { AUI.k = null; renderAP(); return }
  const bk = AUI.k && book[AUI.k];
  if (b.id === "alsave" && bk && alCan()) {
    bk.al = ALG.LIST.map(x => x[0]).filter(a => AUI.d[a] === "c"); bk.am = ALG.LIST.map(x => x[0]).filter(a => AUI.d[a] === "m");
    bk.dt = ALG.DIETS.map(x => x[0]).filter(a => AUI.diet.has(a));
    saveBook(); const k = AUI.k; renderPB(); AUI.k = k; renderAP(); alMsg("Saved."); return;
  }
  if (b.id === "alclear" && bk && alCan()) { delete bk.al; delete bk.am; delete bk.dt; saveBook(); const k = AUI.k; renderPB(); AUI.k = k; alOpen(k); alMsg("Marked as not reviewed."); }
});

/* ---------- recipe and menu panels ---------- */
function alPanel(r, title) {
  const unk = r.unknown.length ? `<div class="warn" style="margin:6px 0 0">Not reviewed yet (${r.unknown.length}): ${esc(r.unknown.join(", "))}. Until they are, this list may be incomplete.</div>` : "";
  return `<h3 class="sec">${esc(title)}</h3>
<div class="alrow"><b>Contains</b> ${r.contains.length ? alChips(r.contains, "bad") : `<span class="note" style="margin:0">${r.unknown.length ? "none of the reviewed ingredients" : "none of the 14"}</span>`}</div>
${r.may.length ? `<div class="alrow"><b>May contain</b> ${alChips(r.may, "warn")}</div>` : ""}
<div class="alrow">${alDiet(r.diet)}</div>${unk}`;
}
function renderAL() {
  const el = document.getElementById("alr"); if (!el) return;
  if (!cur || !(cur.items || []).some(i => i.t === "r" ? i.rid : String(i.n || "").trim())) { el.innerHTML = ""; return }
  el.innerHTML = alPanel(ALG.recipe(cur.items, alRes(), alRecipeOf, [cur.id]), "Allergens");
}
function renderMAL() {
  const el = document.getElementById("mal"); if (!el) return;
  const m = menu[mcur];
  if (!m || !(m.items || []).some(c => c.t === "r" ? c.rid : String(c.n || "").trim())) { el.innerHTML = ""; return }
  el.innerHTML = alPanel(ALG.menu(m.items, alRes(), alRecipeOf), "Allergens per portion");
}

/* ---------- the allergen sheet (Menu tab) ---------- */
function alRows() {
  const S = AUI.sheet, res = alRes();
  const rows = S.of === "menu"
    ? Object.values(menu).map(m => ({ name: m.name || "Untitled", r: ALG.menu(m.items, res, alRecipeOf) }))
    : recipes.filter(r => String(r.name || "").trim()).map(r => ({ name: r.name, r: ALG.recipe(r.items, res, alRecipeOf, [r.id]) }));
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  let hidden = 0;
  const shown = rows.filter(x => {
    if (!S.free.size && !S.diet) return true;
    if (x.r.unknown.length && !(S.diet && x.r.diet[S.diet] === false)) { hidden++; return false }
    if ([...S.free].some(f => x.r.contains.includes(f) || x.r.may.includes(f))) return false;
    if (S.diet && x.r.diet[S.diet] !== true) return false;
    return true;
  });
  return { shown, hidden };
}
const alSym = (r, a) => r.contains.includes(a) ? ["●", "contains"] : r.may.includes(a) ? ["○", "may contain"] : r.unknown.length ? ["?", "unknown"] : ["–", "none"];
const alDietTxt = d => ALG.DIETS.filter(([k]) => d[k] === true).map(x => x[1]).join(", ") || (ALG.DIETS.some(([k]) => d[k] === null) ? "unknown" : "");
function alTable(shown, forPrint) {
  const SHORT = { gluten: "Gluten", nuts: "Tree nuts", sulphites: "Sulphites", crustaceans: "Crustaceans" };
  const head = ALG.LIST.map(([a, n]) => `<th><span title="${esc(n)}">${esc(SHORT[a] || n)}</span></th>`).join("");
  const body = shown.map(x => `<tr><th scope="row">${esc(x.name)}</th>${ALG.LIST.map(([a]) => { const [s, t] = alSym(x.r, a); return `<td title="${t}" aria-label="${esc(ALG.NAME[a])}: ${t}">${s}</td>` }).join("")}<td class="alw">${esc(alDietTxt(x.r.diet))}</td></tr>`).join("");
  const list = shown.map(x => `<div class="alcard"><b>${esc(x.name)}</b><div>${x.r.contains.length ? "Contains: " + esc(x.r.contains.map(k => ALG.NAME[k]).join(", ")) : "Contains none of the reviewed ingredients’ allergens"}${x.r.may.length ? "<br>May contain: " + esc(x.r.may.map(k => ALG.NAME[k]).join(", ")) : ""}${x.r.unknown.length ? `<br><span class="warnt">Not reviewed: ${esc(x.r.unknown.join(", "))}</span>` : ""}${alDietTxt(x.r.diet) ? "<br>" + esc(alDietTxt(x.r.diet)) : ""}</div></div>`).join("");
  return `<div class="alwrap${forPrint ? " alprint" : ""}"><table class="alt"><thead><tr><th>Dish</th>${head}<th>Diet</th></tr></thead><tbody>${body}</tbody></table></div><div class="allist">${list}</div>
<div class="note">● contains · ○ may contain traces · ? an ingredient has not been reviewed, so it can’t be called free · – none</div>`;
}
function renderSheet() {
  const el = document.getElementById("mn"); if (!el) return;
  const S = AUI.sheet, { shown, hidden } = alRows();
  el.innerHTML = `<h2 style="font-size:16px;margin-bottom:4px">Allergen sheet</h2>
<div class="row"><button id="alback">← Menu items</button><button id="alprint" class="pri">🖨 Print</button></div>
<div class="row"><label>Show<select id="alof"><option value="menu"${S.of === "menu" ? " selected" : ""}>Menu items</option><option value="recipes"${S.of === "recipes" ? " selected" : ""}>Recipes</option></select></label>
<label>Diet<select id="aldiet"><option value="">Any</option><option value="vegetarian"${S.diet === "vegetarian" ? " selected" : ""}>Vegetarian</option><option value="vegan"${S.diet === "vegan" ? " selected" : ""}>Vegan</option></select></label></div>
<details${S.free.size ? " open" : ""} style="margin:6px 0"><summary>Free from${S.free.size ? " (" + S.free.size + ")" : ""}</summary><div class="alfree">${ALG.LIST.map(([a, n]) => `<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" data-alfree="${a}"${S.free.has(a) ? " checked" : ""}>${esc(n)}</label>`).join("")}</div></details>
${hidden ? `<div class="warn">${hidden} item${hidden === 1 ? " is" : "s are"} left out because ${hidden === 1 ? "an ingredient has" : "ingredients have"} no allergen information yet.</div>` : ""}
${shown.length ? alTable(shown, false) : `<div class="note">Nothing to show.</div>`}`;
}
document.addEventListener("change", e => {
  const t = e.target, S = AUI.sheet; if (!S.open) return;
  if (t.id === "alof") { S.of = t.value; renderSheet() }
  else if (t.id === "aldiet") { S.diet = t.value; renderSheet() }
  else if (t.dataset.alfree) { if (t.checked) S.free.add(t.dataset.alfree); else S.free.delete(t.dataset.alfree); renderSheet() }
});
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "alsheetb") { AUI.sheet.open = true; renderSheet(); return }
  if (b.id === "alback") { AUI.sheet.open = false; renderMN(); return }
  if (b.id === "alprint") {
    const { shown } = alRows(), S = AUI.sheet;
    let pr = document.getElementById("iprint"); if (!pr) { pr = document.createElement("div"); pr.id = "iprint"; document.body.appendChild(pr) }
    pr.innerHTML = `<h2>Allergens${S.free.size ? " · free from " + esc([...S.free].map(k => ALG.NAME[k]).join(", ")) : ""}${S.diet ? " · " + esc(S.diet) : ""}</h2>${alTable(shown, true)}`;
    document.body.classList.add("pr-on"); setTimeout(() => { window.print(); setTimeout(() => document.body.classList.remove("pr-on"), 500) }, 50);
  }
});
/* the button on the Menu tab */
(function () {
  const orig = window.renderMN; if (typeof orig !== "function") return;
  window.renderMN = function () {
    if (AUI.sheet.open && document.getElementById("mn")) { renderSheet(); return }
    orig.apply(this, arguments);
    const el = document.getElementById("mn"); if (!el || el.querySelector("#alsheetb")) return;
    const h = el.querySelector("h2"); if (h) h.insertAdjacentHTML("afterend", `<div class="row" style="margin:0 0 8px"><button id="alsheetb">Allergen sheet</button></div>`);
    renderMAL();
  };
})();
