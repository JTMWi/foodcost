/* Import recipes: from a Mealie server or from web pages. Pick recipes, review how every ingredient line was read and matched
   to the price list (and choose a picture when there are several), then import. Loaded after the main script; uses its
   helpers ($, esc, key, num, opts, api, showView, me, book, groups, recipes, cur). The server does all the fetching. */
"use strict";
const IM = { step: "source", mode: "mealie", cfg: null, list: null, listErr: "", sel: new Set(), q: "", urls: "", drafts: [], errors: [], busy: false, msg: "", bad: false, auto: true, res: null, test: "" };
const imCan = () => me && ["admin", "manager"].includes(me.role);
const imMsg = (t, bad) => { IM.msg = t; IM.bad = !!bad; const m = $("#immsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } };
(function () {
  const st = document.createElement("style");
  st.textContent = `
#im .imtabs{display:flex;gap:6px;margin:8px 0}#im .imtabs button.on{background:var(--acc);color:var(--onacc,#fff);border-color:var(--acc)}
#im .imlist{max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:8px;margin:6px 0}
#im .imrow{display:flex;gap:10px;align-items:center;padding:7px 10px;border-bottom:1px solid var(--line)}#im .imrow:last-child{border-bottom:0}
#im .imrow label{display:flex;gap:10px;align-items:center;flex:1;margin:0;cursor:pointer}
#im .imtag{font-size:11px;color:var(--mute);border:1px solid var(--line);border-radius:10px;padding:1px 7px}
#im .imd{border:1px solid var(--line);border-radius:10px;margin:10px 0;background:var(--card)}
#im .imd>summary{cursor:pointer;padding:10px 12px;font-weight:600;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#im .imb{padding:2px 12px 12px}
#im .imhead{display:grid;grid-template-columns:1fr 110px;gap:8px;margin:6px 0}
#im .imln{display:grid;grid-template-columns:minmax(120px,1.1fr) 78px 84px minmax(160px,1.4fr) auto;gap:6px;align-items:center;padding:5px 0;border-bottom:1px dashed var(--line)}
#im .imln .src{font-size:12px;color:var(--mute);overflow:hidden;text-overflow:ellipsis}
#im .imln input,#im .imln select{width:100%;min-width:0}
#im .imbad{font-size:12px;border-radius:10px;padding:1px 8px;white-space:nowrap}
#im .imok{color:var(--ok);border:1px solid var(--ok)}#im .imnew{color:var(--acc);border:1px solid var(--acc)}#im .imq{color:var(--bad);border:1px solid var(--bad)}
#im .imc{grid-column:1/-1;font-size:12px;color:var(--mute)}#im .imc button{font-size:12px;padding:1px 8px;margin:0 4px 0 0}
#im .impics{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0}
#im .impic{border:2px solid var(--line);border-radius:10px;padding:3px;background:var(--bg);cursor:pointer;text-align:center;font-size:12px;color:var(--mute);width:150px}
#im .impic img{width:100%;height:110px;object-fit:cover;border-radius:7px;display:block}
#im .impic.on{border-color:var(--acc);box-shadow:0 0 0 2px var(--acc)}#im .impic.need{border-color:var(--bad)}
#im .impic.none{display:flex;align-items:center;justify-content:center;height:116px}
#im textarea{width:100%;min-height:90px}
@media(max-width:820px){#im .imln{grid-template-columns:1fr 1fr 1fr}#im .imln .src,#im .imln .ing{grid-column:1/-1}#im .imhead{grid-template-columns:1fr}}`;
  document.head.appendChild(st);
})();

/* ---------- loading ---------- */
async function imLoadCfg() { try { IM.cfg = await api("GET", "/api/v1/import/settings") } catch (e) { IM.cfg = { mealie: { url: "", token: "", configured: false }, editable: false } } }
async function imLoadList() {
  IM.list = null; IM.listErr = ""; renderIM();
  try { IM.list = (await api("GET", "/api/v1/import/mealie/recipes")).data } catch (e) { IM.list = []; IM.listErr = e.message }
  renderIM();
}
async function imReload() {
  /* the server created recipes and ingredients: bring the page's copies up to date (the page writes the whole price list back on save) */
  const rows = await api("GET", "/api/docs"), saved = [];
  rows.forEach(r => {
    if (r.id === "_prices") { const x = r.data || {}; book = x.book || {}; groups = x.groups || {}; snapPrices() }
    else if (r.id === "_vendors") vendors = (r.data || {}).list || {};
    else if (!String(r.id).startsWith("_") && r.data && Array.isArray(r.data.items)) saved.push(r.data);
  });
  saved.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  recipes = cur && !cur.updated ? [cur, ...saved] : saved;
  if (cur && cur.updated) { const same = saved.find(r => r.id === cur.id); if (same) cur = same }
  fixGroups(); renderDl(); renderList();
}
async function renderIM() {
  const el = $("#im"); if (!el) return;
  if (!IM.cfg) { el.innerHTML = `<div class="note">Loading…</div>`; await imLoadCfg() }
  if (IM.step === "source" && IM.mode === "mealie" && IM.cfg.mealie.configured && IM.list === null && !IM.busy) { IM.busy = true; imLoadList().finally(() => { IM.busy = false }); return }
  el.innerHTML = IM.step === "review" ? imReviewHtml() : IM.step === "done" ? imDoneHtml() : imSourceHtml();
}

/* ---------- step 1: choose what to import ---------- */
function imSourceHtml() {
  const c = IM.cfg.mealie, adm = IM.cfg.editable;
  const tabs = `<div class="imtabs"><button data-imx="mode" data-v="mealie" class="${IM.mode === "mealie" ? "on" : ""}">From Mealie</button><button data-imx="mode" data-v="url" class="${IM.mode === "url" ? "on" : ""}">From a web page</button></div>`;
  let body;
  if (IM.mode === "url") {
    body = `<div class="note" style="margin-top:0">Paste the addresses of recipe pages, one per line (up to 25). Most recipe sites include their recipe in a form this app can read. Pages that build the recipe in the browser, or that block automatic readers, can’t be imported.</div>
<textarea id="imurls" placeholder="https://example.com/recipes/pancakes" style="min-height:110px">${esc(IM.urls)}</textarea>
<div class="row"><button class="pri" data-imx="read" ${IM.busy ? "disabled" : ""}>${IM.busy ? "Reading…" : "Read these pages"}</button></div>`;
  } else {
    const conn = adm ? `<details ${c.configured ? "" : "open"} style="margin:6px 0"><summary>Connection to Mealie ${c.configured ? "· " + esc(c.url) : "· not set up"}</summary>
<div class="row"><label>Address <input id="imurl" value="${esc(c.url)}" placeholder="http://192.168.1.9:9925" style="min-width:260px"></label>
<label>API token <input id="imtok" type="password" autocomplete="off" value="${esc(c.token)}" placeholder="Mealie → your profile → API Tokens" style="min-width:260px"></label></div>
<div class="row"><button data-imx="save">Save</button><button data-imx="test">Test connection</button><span id="imtest" class="note" style="margin:0">${esc(IM.test)}</span></div>
<div class="note">Use the address foodcost can reach directly (for example the one on your own network). An address behind a login portal such as Pangolin asks for a sign-in first, so the token wouldn’t get through. The token is stored on the server and never shown again.</div></details>`
      : (c.configured ? "" : `<div class="warn">Mealie isn’t set up yet. An admin can enter its address and API token here.</div>`);
    let list = "";
    if (c.configured) {
      if (IM.list === null) list = `<div class="note">Loading recipes from Mealie…</div>`;
      else if (IM.listErr) list = `<div class="warn">${esc(IM.listErr)}</div><div class="row"><button data-imx="reload">Try again</button></div>`;
      else {
        const q = key(IM.q), shown = IM.list.filter(r => !q || key(r.name).includes(q) || r.tags.some(t => key(t).includes(q)) || r.categories.some(t => key(t).includes(q)));
        list = `<div class="row"><label>Search <input id="imq" value="${esc(IM.q)}" placeholder="name, tag or category"></label><button data-imx="all">Select all shown</button><button data-imx="none">Clear</button><span class="note" style="margin:0">${IM.list.length} recipes in Mealie · ${IM.sel.size} selected</span></div>
<div class="imlist">${shown.map(r => `<div class="imrow"><label><input type="checkbox" data-imx="pick" data-v="${esc(r.slug)}" ${IM.sel.has(r.slug) ? "checked" : ""}> <span>${esc(r.name)}</span></label>${r.imported ? `<span class="imtag">imported before</span>` : ""}${r.tags.slice(0, 2).map(t => `<span class="imtag">${esc(t)}</span>`).join("")}</div>`).join("") || `<div class="note" style="padding:10px">Nothing matches.</div>`}</div>
<div class="row"><button class="pri" data-imx="read" ${IM.sel.size && !IM.busy ? "" : "disabled"}>${IM.busy ? "Reading…" : `Review ${IM.sel.size || ""} recipe${IM.sel.size === 1 ? "" : "s"}`}</button><span class="note" style="margin:0">Up to 25 at a time.</span></div>`;
      }
    }
    body = conn + list;
  }
  const errs = IM.errors.length ? `<div class="warn" style="margin-top:8px">${IM.errors.map(e => `${esc(e.ref)}: ${esc(e.error)}`).join("<br>")}</div>` : "";
  return `<h2 style="font-size:16px;margin-bottom:4px">Import recipes</h2>
<div class="note" style="margin:0 0 6px">Ingredients are matched to your price list. You’ll check everything before anything is saved.</div>${tabs}${body}${errs}<div id="immsg" class="${IM.bad ? "warn" : "note"}">${esc(IM.msg)}</div>`;
}

/* ---------- step 2: review ---------- */
const imStatus = n => {
  const k = key(n); if (!k) return ["imq", "no name"];
  if (book[k]) return ["imok", "in price list"];
  if (Object.values(groups).some(g => key(g.n) === k)) return ["imok", "group"];
  return ["imnew", "new, no price yet"];
};
function imPicsHtml(d, i) {
  if (!d.images.length) return `<div class="note">No picture found.</div>`;
  const need = d.needsImage && d.pick === undefined;
  const tile = im => `<div class="impic ${d.image === im.id ? "on" : need ? "need" : ""}" data-imx="pic" data-i="${i}" data-v="${esc(im.id)}"><img src="/api/images/${esc(im.id)}" alt="Candidate picture"><div>${esc(im.from || "")}${d.image === im.id ? " · chosen" : ""}</div></div>`;
  return `<div class="note" style="margin:6px 0 0">${d.images.length > 1 ? (need ? "<b>Choose a picture</b> for this recipe:" : "Picture:") : "Picture found (click to keep or drop it):"}</div><div class="impics">${d.images.map(tile).join("")}<div class="impic none ${d.image === null && d.pick !== undefined ? "on" : need ? "need" : ""}" data-imx="pic" data-i="${i}" data-v="">No picture</div></div>`;
}
function imLineHtml(d, i, l, j) {
  const [cls, txt] = imStatus(l.n), flags = [];
  if (l.noQty || !num(l.q)) flags.push("no quantity: counted without cost");
  if (l.approx) flags.push("quantity is approximate");
  if (l.match === "learned" && l.n === l.n0) flags.push("matched from an earlier import");
  const cands = l.match !== "exact" && l.candidates && l.candidates.length ? `<div class="imc">Close matches: ${l.candidates.map(c => `<button data-imx="cand" data-i="${i}" data-j="${j}" data-v="${esc(c.name)}">${esc(c.name)}</button>`).join("")}</div>` : "";
  return `<div class="imln" data-i="${i}" data-j="${j}"><div class="src" title="${esc(l.text)}">${esc(l.text)}</div>
<input data-imd="q" data-i="${i}" data-j="${j}" inputmode="decimal" value="${esc(l.q)}" aria-label="Quantity" placeholder="qty">
<select data-imd="u" data-i="${i}" data-j="${j}" aria-label="Unit">${opts(l.u)}</select>
<div class="ing"><input data-imd="n" data-i="${i}" data-j="${j}" list="imnames" value="${esc(l.n)}" aria-label="Ingredient"></div>
<div><span class="imbad ${cls}" id="imb-${i}-${j}">${esc(txt)}</span> <button data-imx="del" data-i="${i}" data-j="${j}" title="Remove this line" aria-label="Remove line">✕</button></div>
${flags.length || l.note ? `<div class="imc">${esc([l.note, ...flags].filter(Boolean).join(" · "))}</div>` : ""}${cands}</div>`;
}
function imDraftHtml(d, i) {
  const newN = d.lines.filter(l => imStatus(l.n)[0] === "imnew").length;
  const nu = d.nutrition ? `The source states ${d.nutrition.kcal != null ? d.nutrition.kcal + " kcal" : "nutrition values"} per serving; kept as a reference next to the figures worked out from your ingredients.` : "";
  return `<details class="imd" ${i === 0 || IM.drafts.length === 1 ? "open" : ""}><summary><input type="checkbox" data-imd="inc" data-i="${i}" ${d.inc ? "checked" : ""} title="Import this recipe" aria-label="Import this recipe"> ${esc(d.name || "Untitled")} <span class="imtag">${d.lines.length} lines</span>${newN ? `<span class="imtag">${newN} new ingredient${newN === 1 ? "" : "s"}</span>` : ""}${d.alreadyImported ? `<span class="imbad imq">already imported as “${esc(d.alreadyImported)}”</span>` : ""}</summary><div class="imb">
<div class="imhead"><label>Name <input data-imd="name" data-i="${i}" value="${esc(d.name)}"></label><label>Servings <input data-imd="servings" data-i="${i}" inputmode="decimal" value="${esc(d.servings)}"></label></div>
${d.servingsGuessed ? `<div class="note" style="margin:0">The source doesn’t say how many servings. Please set it.</div>` : ""}
${imPicsHtml(d, i)}
<h3 class="sec" style="margin-top:8px">Ingredients</h3>${d.lines.map((l, j) => imLineHtml(d, i, l, j)).join("") || `<div class="note">No ingredient lines.</div>`}
<h3 class="sec" style="margin-top:10px">Steps</h3><textarea data-imd="steps" data-i="${i}" placeholder="One step per line">${esc(d.stepsText)}</textarea>
${nu ? `<div class="note">${esc(nu)}</div>` : ""}${d.url ? `<div class="note">Source: ${esc(d.url)}</div>` : ""}</div></details>`;
}
function imReviewHtml() {
  const names = [...Object.values(book).map(b => b.n), ...Object.values(groups).map(g => g.n)].sort((a, b) => a.localeCompare(b));
  const inc = IM.drafts.filter(d => d.inc), newN = new Set(inc.flatMap(d => d.lines.filter(l => imStatus(l.n)[0] === "imnew").map(l => key(l.n))));
  return `<h2 style="font-size:16px;margin-bottom:4px">Review ${IM.drafts.length} recipe${IM.drafts.length === 1 ? "" : "s"}</h2>
<div class="note" style="margin:0 0 6px">Check each ingredient: the quantity, the unit and which price-list ingredient it is. <b>New</b> names are added to the price list without a price; give them one under Price list to get costs. Nothing is saved until you press Import.</div>
<datalist id="imnames">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
${IM.errors.length ? `<div class="warn">${IM.errors.map(e => `${esc(e.ref)}: ${esc(e.error)}`).join("<br>")}</div>` : ""}
${IM.drafts.map(imDraftHtml).join("")}
<div class="row"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="imauto" ${IM.auto ? "checked" : ""}> Look up nutrition for the new ingredients (USDA, then Open Food Facts)</label></div>
${IM.cfg && IM.cfg.learned ? `<div class="note" style="margin:0 0 6px">Matches you confirm or correct here are remembered for later imports (${IM.cfg.learned} so far). <button data-imx="forget">Forget them all</button></div>` : ""}<div class="note" style="margin:0">${newN.size} new ingredient${newN.size === 1 ? "" : "s"} will be added. Looked-up nutrition is a best guess from the database’s first good match, shown afterwards for you to check. Dutch names often aren’t found in USDA.</div>
<div class="row"><button class="pri" data-imx="commit" ${IM.busy || !inc.length ? "disabled" : ""}>${IM.busy ? "Importing…" : `Import ${inc.length} recipe${inc.length === 1 ? "" : "s"}`}</button><button data-imx="back">Back</button></div>
<div id="immsg" class="${IM.bad ? "warn" : "note"}">${esc(IM.msg)}</div>`;
}

/* ---------- step 3: result ---------- */
function imDoneHtml() {
  const r = IM.res;
  return `<h2 style="font-size:16px;margin-bottom:4px">Imported ${r.recipes.length} recipe${r.recipes.length === 1 ? "" : "s"}</h2>
<div>${r.recipes.map(x => `<div class="imrow"><button data-imx="open" data-v="${esc(x.id)}">${esc(x.name)}</button><span class="imtag">${x.lines} lines</span></div>`).join("")}</div>
${r.newIngredients.length ? `<h3 class="sec">New ingredients (${r.newIngredients.length})</h3><div class="note" style="margin-top:0">They have no price yet, so recipes using them show incomplete costs until you add one.</div><div>${r.newIngredients.map(esc).join(", ")}</div><div class="row"><button class="pri" data-imx="prices">Open the price list</button></div>` : ""}
${r.nutritionFilled.length ? `<h3 class="sec">Nutrition filled in (${r.nutritionFilled.length}), please check</h3><div class="note" style="margin-top:0">First match found in the database. Open the ingredient’s 🥗 in the price list to correct it.</div><div>${r.nutritionFilled.map(f => `${esc(f.ingredient)} ← ${esc(f.from)} <span class="imtag">${esc(f.database)}</span>`).join("<br>")}</div>` : ""}
${r.nutritionMissing.length ? `<h3 class="sec">No nutrition found (${r.nutritionMissing.length})</h3><div>${r.nutritionMissing.map(esc).join(", ")}</div><div class="note">Enter them by hand or search again under Price list → 🥗.</div>` : ""}
<div class="row" style="margin-top:12px"><button data-imx="more">Import more</button></div>`;
}

/* ---------- actions ---------- */
function imPrepare(d) {
  d.inc = true; d.stepsText = (d.steps || []).join("\n"); d.servings = d.servings == null ? "4" : String(d.servings); d.pick = d.needsImage ? undefined : (d.image ? d.image : undefined);
  d.lines.forEach(l => { l.q = l.q === "" ? "" : String(l.q); l.n0 = l.n });
  return d;
}
async function imRead() {
  const body = IM.mode === "url" ? { urls: ($("#imurls") ? $("#imurls").value : IM.urls).split(/\s+/).map(s => s.trim()).filter(Boolean) } : { mealie: [...IM.sel] };
  if (IM.mode === "url") IM.urls = ($("#imurls") || {}).value || IM.urls;
  if (!(body.urls || body.mealie).length) { imMsg("Nothing to read yet.", true); return }
  IM.busy = true; IM.errors = []; imMsg(""); renderIM();
  try {
    const r = await api("POST", "/api/v1/import/preview", body);
    IM.errors = r.errors || []; IM.drafts = r.drafts.map(imPrepare);
    await imReload().catch(() => {}); /* so "in the price list" is judged against what the server has now */
    IM.step = IM.drafts.length ? "review" : "source";
    if (!IM.drafts.length) imMsg("Nothing could be read.", true);
  } catch (e) { imMsg(e.message, true) }
  IM.busy = false; renderIM(); window.scrollTo({ top: 0 });
}
async function imCommit() {
  const inc = IM.drafts.filter(d => d.inc);
  for (const d of inc) {
    if (!String(d.name).trim()) { imMsg("A recipe has no name.", true); return }
    if (!(num(d.servings) > 0)) { imMsg(`Set the servings for “${d.name}”.`, true); return }
    if (d.needsImage && d.pick === undefined) { imMsg(`Choose a picture for “${d.name}” (or “No picture”).`, true); return }
    if (d.lines.some(l => l.n.trim() && !(l.q === "" || num(l.q) >= 0))) { imMsg(`Check the quantities in “${d.name}”.`, true); return }
  }
  const drafts = inc.map(d => ({
    name: d.name.trim(), servings: num(d.servings), type: d.type, ref: d.ref, url: d.url, nutrition: d.nutrition, image: d.pick || null, images: d.images,
    lines: d.lines.filter(l => l.n.trim()).map(l => ({ n: l.n.trim(), q: l.q === "" ? "" : num(l.q), u: l.u, from: l.from || "" })), steps: d.stepsText.split(/\n+/).map(s => s.trim()).filter(Boolean),
  }));
  /* pictures of recipes that were left out are removed as well */
  IM.drafts.filter(d => !d.inc).forEach(d => drafts.push({ name: "-", servings: 1, lines: [], images: d.images, skip: true }));
  IM.busy = true; imMsg(""); renderIM();
  try {
    const payload = drafts.filter(d => !d.skip), skipped = drafts.filter(d => d.skip);
    const r = await api("POST", "/api/v1/import/commit", { drafts: payload, autoNutrition: !!IM.auto, discard: skipped.flatMap(s => s.images.map(i => i.id)) });
    IM.res = r; IM.step = "done"; await imReload(); await imLoadCfg();
  } catch (e) { imMsg(e.message, true) }
  IM.busy = false; renderIM(); window.scrollTo({ top: 0 });
}

document.addEventListener("click", async e => {
  const t = e.target.closest("[data-imx]"); if (!t || !$("#im") || !$("#im").contains(t)) return;
  const x = t.dataset.imx, i = +t.dataset.i, j = +t.dataset.j, v = t.dataset.v;
  if (x === "mode") { IM.mode = v; IM.errors = []; imMsg(""); renderIM() }
  else if (x === "pick") { if (t.checked) IM.sel.add(v); else IM.sel.delete(v); const b = document.querySelector('[data-imx="read"]'); if (b) { b.disabled = !IM.sel.size; b.textContent = `Review ${IM.sel.size || ""} recipe${IM.sel.size === 1 ? "" : "s"}` } return }
  else if (x === "all") { (IM.list || []).filter(r => !IM.q || key(r.name).includes(key(IM.q)) || r.tags.some(t2 => key(t2).includes(key(IM.q)))).forEach(r => IM.sel.add(r.slug)); renderIM() }
  else if (x === "none") { IM.sel.clear(); renderIM() }
  else if (x === "forget") { try { const r = await api("DELETE", "/api/v1/import/learned"); if (IM.cfg) IM.cfg.learned = 0; imMsg(`Forgot ${r.forgotten} remembered match${r.forgotten === 1 ? "" : "es"}. Lines already read keep their current match.`); renderIM() } catch (err) { imMsg(err.message, true) } }
  else if (x === "reload") imLoadList();
  else if (x === "read") imRead();
  else if (x === "save" || x === "test") {
    const url = $("#imurl").value.trim(), tok = $("#imtok").value;
    try {
      if (x === "save") {
        IM.cfg = await api("PUT", "/api/v1/import/settings", { mealie: { url, token: tok } }); IM.list = null; IM.test = "Saved."; renderIM();
      } else {
        $("#imtest").textContent = "Testing…";
        const r = await api("POST", "/api/v1/import/mealie/test", { url, token: tok });
        IM.test = r.ok ? `Connected to Mealie ${r.version}${r.user ? " as " + r.user : ""} (${r.ms} ms).` : r.error; $("#imtest").textContent = IM.test; $("#imtest").className = r.ok ? "note" : "warn";
      }
    } catch (err) { IM.test = err.message; const el = $("#imtest"); if (el) { el.textContent = err.message; el.className = "warn" } }
  }
  else if (x === "pic") { const d = IM.drafts[i]; d.pick = v || null; d.image = v || null; renderIM() }
  else if (x === "cand") { const l = IM.drafts[i].lines[j]; l.n = v; renderIM() }
  else if (x === "del") { IM.drafts[i].lines.splice(j, 1); renderIM() }
  else if (x === "commit") imCommit();
  else if (x === "back") { IM.step = "source"; IM.drafts = []; renderIM() }
  else if (x === "more") { IM.step = "source"; IM.drafts = []; IM.sel.clear(); IM.list = null; IM.res = null; IM.errors = []; renderIM() }
  else if (x === "prices") { IM.step = "source"; showView("pb") }
  else if (x === "open") { const r = recipes.find(z => z.id === v); if (r) setCur(r) }
});
document.addEventListener("input", e => {
  const t = e.target; if (!$("#im") || !$("#im").contains(t)) return;
  if (t.id === "imq") { IM.q = t.value; const pos = t.selectionStart; renderIM(); const n = $("#imq"); if (n) { n.focus(); n.setSelectionRange(pos, pos) } return }
  if (t.id === "imurls") { IM.urls = t.value; return }
  const f = t.dataset.imd; if (!f) return;
  const d = IM.drafts[+t.dataset.i], j = +t.dataset.j;
  if (f === "name") d.name = t.value; else if (f === "servings") d.servings = t.value; else if (f === "steps") d.stepsText = t.value;
  else if (f === "q") d.lines[j].q = t.value;
  else if (f === "n") { d.lines[j].n = t.value; const b = document.getElementById(`imb-${t.dataset.i}-${j}`); if (b) { const [c, s] = imStatus(t.value); b.className = "imbad " + c; b.textContent = s } }
});
document.addEventListener("change", e => {
  const t = e.target; if (!$("#im") || !$("#im").contains(t)) return;
  if (t.id === "imauto") { IM.auto = t.checked; return }
  const f = t.dataset.imd; if (!f) return;
  const d = IM.drafts[+t.dataset.i];
  if (f === "u") d.lines[+t.dataset.j].u = t.value;
  else if (f === "inc") { d.inc = t.checked; renderIM() }
});
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "imp") { if (pv === "im") backToRecipe(); else { IM.step = IM.step === "done" ? "source" : IM.step; showView("im") } }
});
(async function () {
  for (let i = 0; i < 50 && !me; i++) await new Promise(r => setTimeout(r, 100));
  const b = $("#imp"); if (b) b.hidden = !imCan();
})();
