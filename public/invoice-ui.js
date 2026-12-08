/* Invoice and delivery-note import (server side: invoice.js, invoice-read.js). Opened from the Price list: pick a file and a reader,
   check how every line was matched to the price list, update the prices, and see what that does to recipes, menu items and margins.
   Colours: a lower cost is green and a higher cost red; a lower margin is red and a higher margin green (every figure also has an arrow and a sign).
   Loaded after the main script and pricehist-ui.js; uses $, esc, U, book, vendors, me, imReload, renderPB. Managers and admins only. */
"use strict";
const NV = { open: false, step: "pick", readers: null, cfg: null, past: null, file: null, reader: "", vendor: "", data: null, lines: [], dry: null, res: null, busy: false, msg: "", bad: false, vatDone: false, setOpen: false, poll: null };
const nvOk = () => { try { return !!me && ["admin", "manager"].includes(me.role) } catch (e) { return false } };
const nvCur = () => { try { return ($("#cur") && $("#cur").value) || "" } catch (e) { return "" } };
/* round half up on the decimal value (0.3615 -> 0.362), 3 decimals for amounts under 10 because recipe costs per serving are small */
const nvR = (v, d) => { const f = 10 ** d; return (Math.round(Number((Math.abs(v) * f).toPrecision(12))) / f).toFixed(d) };
const nvD = (v, d) => d == null ? (Math.abs(v) < 10 && v !== 0 ? 3 : 2) : d;
const nvM = (v, d) => v == null || isNaN(v) ? "–" : (v < 0 ? "−" : "") + nvCur() + nvR(v, nvD(v, d));
const nvS = (v, d) => v == null || isNaN(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + nvCur() + nvR(v, nvD(v, d));
const nvP = (p, d) => p == null ? "" : (p > 0 ? "+" : p < 0 ? "−" : "") + Math.abs(p).toFixed(d == null ? 1 : d).replace(/\.0+$/, "") + "%";
const nvA = c => c > 0.00005 ? "▲" : c < -0.00005 ? "▼" : "=";
/* cost: up is bad (red), down is good (green). margin: the other way round. */
const nvCls = (c, costLike) => Math.abs(c || 0) < 0.00005 ? "nvflat" : (c > 0) === !!costLike ? "nvbad" : "nvgood";
const nvChg = (o, costLike, money) => !o || o.change == null ? "" : `<span class="${nvCls(o.change, costLike)}" title="${costLike ? "Higher cost is red, lower cost green" : "Lower margin is red, higher margin green"}">${nvA(o.change)} ${esc(money ? nvS(o.change) : nvP(o.change, 2))}${money && o.percent != null ? ` (${esc(nvP(o.percent))})` : ""}</span>`;
async function nvApi(method, url, body, raw) {
  const h = { "X-Requested-With": "recipe-app" }; if (body !== undefined) h["Content-Type"] = "application/json"; if (raw) h["Content-Type"] = "application/octet-stream";
  const r = await fetch(url, { method, credentials: "same-origin", headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
  let d = null; try { d = await r.json() } catch (e) { }
  if (!r.ok) throw new Error((d && (d.error || d.message)) || "HTTP " + r.status);
  return d;
}
(function () {
  const st = document.createElement("style");
  st.textContent = `
#nvp .nvgood{color:var(--ok);font-weight:600}#nvp .nvbad{color:var(--bad);font-weight:600}#nvp .nvflat{color:var(--mute)}
#nvp .nvrd{display:flex;gap:8px;align-items:flex-start;margin:6px 0;cursor:pointer}#nvp .nvrd input{margin-top:3px;width:auto}#nvp .nvrd.off{opacity:.55;cursor:default}
#nvp .nvban{border:1px solid var(--ok);border-radius:10px;padding:10px 12px;margin:8px 0;background:var(--card)}
#nvp .nvban b{color:var(--ok)}#nvp h4{margin:16px 0 4px;font-size:14px}
#nvp .nvtag{font-size:11px;border:1px solid var(--line);border-radius:10px;padding:0 7px;color:var(--mute);white-space:nowrap}#nvp .nvtag.ok{color:var(--ok);border-color:var(--ok)}#nvp .nvtag.new{color:var(--acc);border-color:var(--acc)}
#nvp .nvc button{font-size:12px;padding:1px 8px;margin:2px 4px 0 0}
#nvp td input.sm,#nvp td select{width:100%;min-width:0}#nvp table{min-width:880px}
#nvp .nvas{font-size:11px;color:var(--bad)}
#nvp .nvlist td{padding:4px 6px}
#nvp .row>label{min-width:0}#nvp input[type=file]{width:100%;max-width:100%;min-width:0}
#nvp details{margin:10px 0}#nvp summary{cursor:pointer;font-weight:600}
@media(max-width:900px){#nvp table{min-width:0}}`;
  document.head.appendChild(st);
})();

/* ---- the entry in the Price list ---- */
function nvAttach() {
  if (!nvOk()) return;
  const h = document.querySelector("#pb .pblist h3"); if (!h) return;
  if (!document.getElementById("nvopen")) {
    const ph = document.getElementById("phopen");
    if (ph) ph.insertAdjacentHTML("afterend", `<button id="nvopen" style="margin-left:6px">Import invoice</button>`);
    else h.insertAdjacentHTML("afterend", `<div class="row" style="margin:0 0 8px"><button id="nvopen">Import invoice</button></div>`);
  }
  if (!document.getElementById("nvp")) {
    const anchor = document.getElementById("phc") || (document.getElementById("nvopen").closest(".row"));
    anchor.insertAdjacentHTML("afterend", `<section id="nvp" class="pbadd" hidden aria-label="Import an invoice"></section>`);
  }
  nvDraw();
}
/* ---- supplier price comparison (what each supplier last charged per kg, litre or piece, from applied invoices) ---- */
function nvSup() {
  const S = NV.sup;
  let body = `<div class="note">Opening this compares the supplier prices on your applied invoices.</div>`;
  if (S === "loading") body = `<div class="note">Loading…</div>`;
  else if (S && S.error) body = `<div class="warn">${esc(S.error)}</div>`;
  else if (S) {
    const rows = S.data.map(x => `<tr><td data-l="Ingredient">${esc(x.ingredient)}</td><td data-l="Suppliers">${x.suppliers.map(s => `<span class="${s.cheapest ? "nvgood" : ""}" title="${esc(s.packSize + " " + s.unit + " for " + nvM(s.price) + ", " + new Date(s.at).toLocaleDateString())}">${esc(s.vendor)} ${nvM(s.unitPrice)}/${esc(x.per)}${s.cheapest ? " ✓" : ""}</span>`).join(" · ")}</td><td data-l="Gap">${x.spreadPercent ? esc(nvP(x.spreadPercent, 0).replace(/^\+/, "")) + " dearest vs cheapest" : ""}</td></tr>`).join("");
    body = S.data.length ? `<div class="scroll"><table class="nvlist"><thead><tr><th>Ingredient</th><th>Last price per supplier (cheapest ticked)</th><th>Gap</th></tr></thead><tbody>${rows}</tbody></table></div><div class="note">Only ingredients priced by two or more suppliers. Prices come from invoices applied with a supplier name.</div>`
      : `<div class="note">No ingredient has been priced by two suppliers yet (${S.invoices} applied invoice${S.invoices === 1 ? "" : "s"} with prices). Fill in the supplier name when you import an invoice.</div>`;
  }
  return `<details id="nvsup"${NV.supOpen ? " open" : ""}><summary>Compare suppliers</summary>${body}</details>`;
}
document.addEventListener("toggle", async e => {
  if (!e.target || e.target.id !== "nvsup") return;
  NV.supOpen = e.target.open;
  if (!e.target.open || NV.sup) return;
  NV.sup = "loading"; nvDraw();
  try { NV.sup = await nvApi("GET", "/api/v1/invoices/suppliers") } catch (er) { NV.sup = { error: er.message } }
  nvDraw();
}, true);
onRender("renderPB", nvAttach);

async function nvLoad() {
  try { NV.cfg = await nvApi("GET", "/api/v1/invoices/settings"); NV.readers = NV.cfg.readers } catch (e) { NV.cfg = null; NV.readers = []; nvMsg(e.message, true) }
  try { NV.past = (await nvApi("GET", "/api/v1/invoices")).data } catch (e) { NV.past = [] }
  if (NV.cfg && NV.cfg.ocr.installing) nvPoll();
  NV.loading = false; nvDraw();
}
function nvPoll() {
  clearTimeout(NV.poll);
  NV.poll = setTimeout(async () => {
    try { NV.cfg = await nvApi("GET", "/api/v1/invoices/settings"); NV.readers = NV.cfg.readers } catch (e) { return }
    if (NV.step === "pick") nvDraw();
    if (NV.cfg.ocr.installing) nvPoll();
  }, 2000);
}
function nvMsg(t, bad) { NV.msg = t; NV.bad = !!bad; const m = document.getElementById("nvmsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
const nvAuto = f => { const n = (f && f.name || "").toLowerCase(), r = NV.readers || [], ok = id => (r.find(x => x.id === id) || {}).available; if (/\.(csv|xlsx)$/.test(n)) return "builtin"; if (/\.(jpe?g|png|webp)$/.test(n) || /^image\//.test(f && f.type || "")) return ok("tesseract") ? "tesseract" : ok("ai") ? "ai" : "builtin"; return "builtin" };

/* ---- drawing ---- */
function nvDraw() {
  const el = document.getElementById("nvp"); if (!el) return;
  el.hidden = !NV.open; if (!NV.open) return;
  if (!NV.readers || NV.past === null) { if (!NV.loading) { NV.loading = true; el.innerHTML = `<div class="note">Loading…</div>`; nvLoad().finally(() => { NV.loading = false }) } return }
  el.innerHTML = NV.step === "pick" ? nvPick() : NV.step === "review" ? nvReview() : nvResult();
}
function nvPick() {
  const rs = NV.readers.map(r => `<label class="nvrd${r.available ? "" : " off"}"><input type="radio" name="nvr" value="${esc(r.id)}"${NV.reader === r.id ? " checked" : ""}${r.available ? "" : " disabled"}><span><b>${esc(r.name)}</b>${r.available ? "" : ` <span class="nvtag">not available</span>`}<br><span class="note" style="margin:0">${esc(r.note)}${r.error ? " " + esc(r.error) : ""}</span></span></label>`).join("");
  const vl = Object.values(vendors || {}).map(v => `<option value="${esc(v.n || v.name || "")}">`).join("");
  const past = NV.past && NV.past.length ? `<details><summary>Earlier imports (${NV.past.length})</summary><div class="scroll"><table class="nvlist"><thead><tr><th>When</th><th>Supplier</th><th>File</th><th>Prices</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${NV.past.slice(0, 20).map(p => `<tr><td data-l="When">${esc(new Date(p.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }))}</td><td data-l="Supplier">${esc(p.vendor || "–")}</td><td data-l="File">${esc(p.filename)}</td><td data-l="Prices">${esc(p.summary.ingredients)} updated · ${esc(p.summary.recipes)} recipes · ${esc(p.summary.menuItems)} menu items</td><td><button data-nvx="past" data-nvid="${esc(p.id)}">Show what changed</button></td></tr>`).join("")}</tbody></table></div></details>` : "";
  return `<h3>Import an invoice or delivery note</h3>
<div class="note" style="margin:0 0 8px">Updates prices from a supplier document. You check every line first; nothing is saved until you press Update prices, and one undo in the History tab puts the old prices back.</div>
<div class="row" style="margin-top:0"><label>File (PDF, photo, CSV or Excel)<input type="file" id="nvfile" accept=".pdf,.csv,.xlsx,image/jpeg,image/png,image/webp"></label><label>Supplier<input id="nvvendor" list="nvvl" value="${esc(NV.vendor)}" placeholder="optional"><datalist id="nvvl">${vl}</datalist></label></div>
<div style="margin:8px 0"><b style="font-size:13px">Reader</b>${rs}<div class="note" style="margin:0">CSV and Excel files are always read by the built-in reader.</div></div>
<div class="row"><button class="pri" data-nvx="read"${NV.busy ? " disabled" : ""}>${NV.busy ? "Reading…" : "Read the invoice"}</button><button data-nvx="close">Close</button></div>
<div id="nvmsg" class="${NV.bad ? "warn" : "note"}">${esc(NV.msg)}</div>${past}${nvSup()}${NV.cfg && NV.cfg.editable ? nvSettings() : ""}`;
}
function nvSettings() {
  const o = NV.cfg.ocr, ai = NV.cfg.ai;
  const os = o.installing ? "Installing…" : o.installed ? "Installed." : o.error ? "Install failed: " + o.error : o.enabled ? "Waiting to install." : "Off.";
  return `<details id="nvset"${NV.setOpen ? " open" : ""}><summary>Reader settings (admin)</summary>
<h4>Tesseract (reads photos and scans on this server)</h4>
<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="nvocr" style="width:auto"${o.enabled ? " checked" : ""}${o.fromEnvironment ? " disabled" : ""}> Switch on Tesseract</label>
<div class="note" style="margin:2px 0 0">Nothing is installed until this is on. Switching it on downloads tesseract.js and English and Dutch language data (about 40 MB) into the data folder; switching it off removes them again. ${o.fromEnvironment ? "It is on because FOODCOST_OCR=tesseract is set." : "The environment variable FOODCOST_OCR=tesseract switches it on at start-up."} Status: <b>${esc(os)}</b></div>
<h4>AI reader (best for photos and difficult layouts)</h4>
<div class="note" style="margin:0 0 6px">The invoice is sent to the provider you choose, using your own API key. The key is kept encrypted on this server and never shown again.</div>
<div class="row" style="margin-top:0"><label>Provider<select id="nvaip"><option value="">None</option>${ai.providers.map(p => `<option value="${esc(p.id)}"${ai.provider === p.id ? " selected" : ""}>${esc(p.name)}${p.pdf ? "" : " (photos only)"}</option>`).join("")}</select></label>
<label>Model<input id="nvaim" value="${esc(ai.model)}" placeholder="${esc((ai.providers.find(p => p.id === ai.provider) || {}).defaultModel || "default")}"></label>
<label>API key<input id="nvaik" type="password" autocomplete="off" value="" placeholder="${ai.keySet ? esc(ai.keyHint) + " saved" : "paste a key"}"></label></div>
<div class="row"><button data-nvx="aisave">Save AI settings</button>${ai.keySet ? `<button data-nvx="aiclear">Remove the key</button>` : ""}</div></details>`;
}
/* ---- review ---- */
const nvUnit = (price, pq, unit) => { const u = U[unit], p = Number(price), q = Number(pq); if (!u || !(q > 0) || !(p >= 0) || price === "" ) return null; return { t: u[0], base: p / (q * u[1]) } };
function nvDiff(l) {
  const o = l.old, now = nvUnit(l.price, l.pq, l.unit);
  if (!o) return `<span class="nvtag new">new ingredient</span>`;
  const was = `${nvM(o.price, 2)} per ${o.packSize} ${esc(o.unit)}`, a = nvUnit(o.price, o.packSize, o.unit);
  let ch = "";
  if (a && now && a.t === now.t && a.base > 0) { const p = (now.base / a.base - 1) * 100; ch = `<br><span class="${nvCls(p, true)}">${nvA(p)} ${esc(nvP(p))}</span>`; }
  else if (now) ch = `<br><span class="note" style="margin:0">units differ</span>`;
  return `<span class="note" style="margin:0">was ${was}</span>${ch}`;
}
function nvTag(l) { return l.create ? (l.name ? `<span class="nvtag new">new ingredient</span>` : "") : l.via === "sku" ? `<span class="nvtag ok">article number</span>` : l.via === "memory" ? `<span class="nvtag ok">remembered</span>` : l.via === "name" ? `<span class="nvtag ok">name match</span>` : `<span class="nvtag">chosen</span>` }
function nvReview() {
  const d = NV.data, n = NV.lines.filter(l => l.inc).length;
  const rows = NV.lines.map((l, i) => `<tr data-nvr="${i}"><td data-l="Use"><input type="checkbox" data-nvf="inc" ${l.inc ? "checked" : ""} aria-label="Use this line"></td>
<td data-l="Invoice line"><b style="font-weight:600">${esc(l.description)}</b><div class="note" style="margin:0">${[l.sku ? "article " + esc(l.sku) : "", l.quantity != null ? esc(l.quantity) + (l.quantityUnit ? " " + esc(l.quantityUnit) : "") + " ×" : "", l.invUnit != null ? esc(l.invUnit) : ""].filter(Boolean).join(" ")}</div></td>
<td data-l="Ingredient"><input class="sm" data-nvf="name" list="nvdl" value="${esc(l.name)}" aria-label="Ingredient" placeholder="ingredient name"><div class="nvtagc" data-nvt>${nvTag(l)}</div>${l.cands.length && l.via !== "sku" ? `<div class="nvc">${l.cands.slice(0, 3).filter(c => c !== l.name).map(c => `<button data-nvx="cand" data-nvi="${i}" data-nvn="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : ""}</td>
<td data-l="Price per pack"><input class="sm" data-nvf="price" inputmode="decimal" value="${esc(l.price)}" aria-label="Price per pack"></td>
<td data-l="Pack size"><input class="sm" data-nvf="pq" inputmode="decimal" value="${esc(l.pq)}" aria-label="Pack size">${l.assumed ? `<div class="nvas">assumed: check the pack size</div>` : ""}</td>
<td data-l="Unit"><select data-nvf="unit" aria-label="Unit">${Object.keys(U).map(u => `<option${u === l.unit ? " selected" : ""}>${esc(u)}</option>`).join("")}</select></td>
<td data-l="Compared with now" data-nvd>${nvDiff(l)}</td></tr>`).join("");
  return `<h3>Check the lines</h3>
<div class="note" style="margin:0 0 6px">${esc(d.file.name)} · read with ${esc(d.reader === "ai" ? "the AI reader" : d.reader === "tesseract" ? "Tesseract" : "the built-in reader")} · ${NV.lines.length} line${NV.lines.length === 1 ? "" : "s"}${d.number ? " · number " + esc(d.number) : ""}${d.date ? " · " + esc(d.date) : ""}. Lines without a match are left unticked: tick one to add it to the price list as a new ingredient.</div>
${d.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join("")}${d.duplicates.length ? `<div class="warn">More than one line matches ${esc(d.duplicates.join(", "))}: the last one wins.</div>` : ""}
<div class="row" style="margin-top:6px"><label>Supplier<input id="nvvendor" list="nvvl" value="${esc(NV.vendor)}" placeholder="optional"></label><label>Prices on this invoice include VAT of (%)<input id="nvvat" class="sm" inputmode="decimal" placeholder="0"></label><button data-nvx="vat"${NV.vatDone ? " disabled" : ""}>${NV.vatDone ? "VAT taken off" : "Take VAT off"}</button></div>
<datalist id="nvdl">${Object.values(book).map(b => `<option value="${esc(b.n)}">`).join("")}</datalist><datalist id="nvvl">${Object.values(vendors || {}).map(v => `<option value="${esc(v.n || v.name || "")}">`).join("")}</datalist>
<div class="scroll"><table><thead><tr><th>Use</th><th>Invoice line</th><th>Ingredient</th><th>Price per pack</th><th>Pack size</th><th>Unit</th><th>Compared with now</th></tr></thead><tbody>${rows || `<tr><td colspan="7">No lines were found. Try another reader.</td></tr>`}</tbody></table></div>
<div class="row"><button class="pri" data-nvx="apply"${NV.busy || !n ? " disabled" : ""}>${NV.busy ? "Updating…" : `Update ${n} price${n === 1 ? "" : "s"}`}</button><button data-nvx="dry"${NV.busy || !n ? " disabled" : ""}>Preview the effect first</button><button data-nvx="back">Back</button></div>
<div id="nvmsg" class="${NV.bad ? "warn" : "note"}">${esc(NV.msg)}</div>${NV.dry ? `<h4>Effect if you update these prices</h4>${nvImpact(NV.dry)}` : ""}`;
}
/* ---- the notification: what changed and what it does ---- */
const nvAbs = o => o && o.percent != null ? Math.abs(o.percent) : o && o.change != null ? Math.abs(o.change) : 0;
function nvSorted(I) {/* biggest impact first (the default), or by name */
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" });
  if (NV.sort === "name") return { ...I, ingredients: [...I.ingredients].sort(byName), recipes: [...I.recipes].sort(byName), menuItems: [...I.menuItems].sort(byName) };
  const big = (a, b) => nvAbs(b) - nvAbs(a);
  return { ...I, ingredients: [...I.ingredients].sort((a, b) => big(a.unitChange, b.unitChange)), recipes: [...I.recipes].sort((a, b) => big(a.costPerServing, b.costPerServing)), menuItems: [...I.menuItems].sort((a, b) => big(a.marginPercent, b.marginPercent)) };
}
function nvImpact(I0) {
  const I = nvSorted(I0), s = I.summary;
  const ing = I.ingredients.length ? `<div class="scroll"><table class="nvlist"><thead><tr><th>Ingredient</th><th>Was</th><th>Now</th><th>Change</th></tr></thead><tbody>${I.ingredients.map(i => { const u = i.unitChange; return `<tr><td data-l="Ingredient"><b style="font-weight:600">${esc(i.name)}</b>${i.created ? ` <span class="nvtag new">new</span>` : ""}</td><td data-l="Was">${i.old ? esc(nvM(i.old.price, 2)) + " per " + esc(i.old.packSize) + " " + esc(i.old.unit) + (i.old.unitPrice ? `<div class="note" style="margin:0">${esc(nvM(i.old.unitPrice.value))} per ${esc(i.old.unitPrice.per)}</div>` : "") : "–"}</td><td data-l="Now">${esc(nvM(i.new.price, 2))} per ${esc(i.new.packSize)} ${esc(i.new.unit)}${i.new.unitPrice ? `<div class="note" style="margin:0">${esc(nvM(i.new.unitPrice.value))} per ${esc(i.new.unitPrice.per)}</div>` : ""}</td><td data-l="Change">${u ? `<span class="${nvCls(u.change, true)}">${nvA(u.change)} ${esc(nvP(u.percent))}</span>` : i.created ? "" : `<span class="note" style="margin:0">pack or unit changed</span>`}</td></tr>` }).join("")}</tbody></table></div>` : `<div class="note">No price changed.</div>`;
  const rec = I.recipes.length ? `<div class="scroll"><table class="nvlist"><thead><tr><th>Recipe</th><th>Cost per serving was</th><th>Now</th><th>Change</th><th>Because of</th></tr></thead><tbody>${I.recipes.map(r => `<tr><td data-l="Recipe"><b style="font-weight:600">${esc(r.name)}</b></td><td data-l="Cost per serving was">${esc(nvM(r.costPerServing.old))}</td><td data-l="Now" class="${nvCls(r.costPerServing.change, true)}">${esc(nvM(r.costPerServing.new))}${r.incomplete.new ? ` <span class="nvtag">some lines have no price</span>` : ""}</td><td data-l="Change">${nvChg(r.costPerServing, true, true)}</td><td data-l="Because of" class="note">${esc(r.ingredients.join(", "))}</td></tr>`).join("")}</tbody></table></div>` : `<div class="note">No recipe costs changed.</div>`;
  const mn = I.menuItems.length ? `<div class="scroll"><table class="nvlist"><thead><tr><th>Menu item</th><th>Cost was</th><th>Cost now</th><th>Margin was</th><th>Margin now</th><th>Margin %</th></tr></thead><tbody>${I.menuItems.map(m => `<tr><td data-l="Menu item"><b style="font-weight:600">${esc(m.name)}</b>${m.category ? `<div class="note" style="margin:0">${esc(m.category)}</div>` : ""}</td><td data-l="Cost was">${esc(nvM(m.cost.old))}</td><td data-l="Cost now" class="${nvCls(m.cost.change, true)}">${esc(nvM(m.cost.new))}<div>${nvChg(m.cost, true, true)}</div>${m.incomplete.new ? ` <span class="nvtag">some lines have no price</span>` : ""}</td><td data-l="Margin was">${m.margin.old == null ? "–" : esc(nvM(m.margin.old))}</td><td data-l="Margin now" class="${nvCls(m.margin.change, false)}">${m.margin.new == null ? "no selling price" : esc(nvM(m.margin.new))}<div>${nvChg(m.margin, false, true)}</div></td><td data-l="Margin %" class="${nvCls(m.marginPercent.change, false)}">${m.marginPercent.new == null ? "–" : esc(m.marginPercent.old == null ? "" : m.marginPercent.old.toFixed(1) + "% → ") + esc(m.marginPercent.new.toFixed(1)) + "%"}<div>${m.marginPercent.change == null ? "" : `<span class="${nvCls(m.marginPercent.change, false)}">${nvA(m.marginPercent.change)} ${esc((m.marginPercent.change > 0 ? "+" : m.marginPercent.change < 0 ? "−" : "") + Math.abs(m.marginPercent.change).toFixed(1))} points</span>`}</div></td></tr>`).join("")}</tbody></table></div>` : `<div class="note">No menu item costs changed.</div>`;
  return `<div class="row" style="margin:0 0 4px"><label>Sort lists by<select data-nvsort aria-label="Sort the lists by"><option value="impact"${NV.sort === "name" ? "" : " selected"}>Biggest change first</option><option value="name"${NV.sort === "name" ? " selected" : ""}>Name</option></select></label></div><div class="note" style="margin:0 0 2px">Cost: <span class="nvgood">lower is green</span>, <span class="nvbad">higher is red</span>. Margin (selling price minus cost): <span class="nvbad">lower is red</span>, <span class="nvgood">higher is green</span>.</div>
<h4>Ingredients with new prices (${s.ingredients})</h4>${ing}<h4>Recipes affected (${s.recipes})</h4>${rec}<h4>Menu items affected (${s.menuItems})</h4>${mn}`;
}
function nvResult() {
  const R = NV.res, s = R.summary;
  return `<div class="nvban" role="status"><b>✔ ${s.ingredients} price${s.ingredients === 1 ? "" : "s"} updated</b>${R.filename ? " from " + esc(R.filename) : ""}${R.vendor ? " (" + esc(R.vendor) + ")" : ""}. ${s.recipes} recipe${s.recipes === 1 ? "" : "s"} and ${s.menuItems} menu item${s.menuItems === 1 ? "" : "s"} cost${s.recipes + s.menuItems === 1 ? "s" : ""} something different now${s.menuItemsMarginDown ? `; <span class="nvbad">${s.menuItemsMarginDown} margin${s.menuItemsMarginDown === 1 ? "" : "s"} went down</span>` : ""}${s.menuItemsMarginUp ? `; <span class="nvgood">${s.menuItemsMarginUp} went up</span>` : ""}.${NV.fromPast ? "" : " If it was a mistake, the History tab can undo the whole import in one step."}</div>
${nvImpact(R)}<div class="row"><button data-nvx="csv">Download as CSV</button><button data-nvx="again" class="pri">Import another</button><button data-nvx="close">Close</button></div>`;
}
function nvCsv() {
  const R = NV.res, q = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`, rows = [["type", "name", "because of", "cost old", "cost new", "cost change", "cost change %", "margin old", "margin new", "margin change", "margin % old", "margin % new"]];
  R.recipes.forEach(r => rows.push(["recipe (per serving)", r.name, r.ingredients.join("; "), r.costPerServing.old, r.costPerServing.new, r.costPerServing.change, r.costPerServing.percent, "", "", "", "", ""]));
  R.menuItems.forEach(m => rows.push(["menu item", m.name, m.ingredients.join("; "), m.cost.old, m.cost.new, m.cost.change, m.cost.percent, m.margin.old, m.margin.new, m.margin.change, m.marginPercent.old, m.marginPercent.new]));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + rows.map(r => r.map(q).join(",")).join("\r\n")], { type: "text/csv" })); a.download = "price-update-impact.csv"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 500);
}

/* ---- actions ---- */
function nvPayload() {
  const out = [];
  for (const [i, l] of NV.lines.entries()) {
    if (!l.inc) continue;
    const price = Number(String(l.price).replace(",", ".")), pq = Number(String(l.pq).replace(",", "."));
    if (!String(l.name).trim()) return { err: "Line " + (i + 1) + " has no ingredient name.", i };
    if (!(price > 0)) return { err: "Line " + (i + 1) + " needs a price above 0.", i };
    if (!(pq > 0)) return { err: "Line " + (i + 1) + " needs a pack size above 0.", i };
    out.push({ ingredient: String(l.name).trim(), create: l.create, price, packSize: pq, unit: l.unit, sku: l.sku, description: l.description });
  }
  return { lines: out };
}
async function nvRead() {
  const f = NV.file; if (!f) return nvMsg("Choose a file first.", true);
  const v = document.getElementById("nvvendor"); NV.vendor = v ? v.value.trim() : NV.vendor;
  const rd = NV.reader || nvAuto(f); NV.busy = true; nvMsg("Reading… photos can take half a minute."); nvDraw();
  try {
    const d = await nvApi("POST", `/api/v1/invoices/preview?reader=${encodeURIComponent(rd)}&filename=${encodeURIComponent(f.name)}&vendor=${encodeURIComponent(NV.vendor)}`, undefined, await f.arrayBuffer());
    NV.data = d; NV.vendor = d.vendor || NV.vendor; NV.vatDone = false; NV.dry = null;
    NV.lines = d.lines.map(l => ({ inc: l.match.via !== "none" && !l.create, name: l.create ? l.suggestedName : l.match.ingredient, create: l.create, via: l.match.via, cands: l.match.candidates || [], description: l.description, sku: l.sku, quantity: l.quantity, quantityUnit: l.quantityUnit, invUnit: l.invoiceUnitPrice, price: l.new.price, pq: l.new.packSize, unit: l.new.unit, assumed: l.new.assumed, old: l.old }));
    NV.step = "review"; NV.msg = "";
  } catch (e) { nvMsg(e.message, true) }
  NV.busy = false; nvDraw();
}
async function nvApply(dry) {
  const p = nvPayload(); if (p.err) { nvMsg(p.err, true); const r = document.querySelector(`tr[data-nvr="${p.i}"] input[data-nvf="name"]`); if (r) r.focus(); return }
  const v = document.getElementById("nvvendor"); if (v) NV.vendor = v.value.trim();
  NV.busy = true; nvMsg(dry ? "Working out the effect…" : "Updating prices…"); nvDraw();
  try {
    const R = await nvApi("POST", "/api/v1/invoices/apply", { id: NV.data.id, vendor: NV.vendor, lines: p.lines, dryRun: !!dry });
    if (dry) { NV.dry = R; nvMsg("") }
    else {
      NV.res = { ...R, filename: NV.data.file.name, vendor: NV.vendor }; NV.fromPast = false; NV.step = "result"; NV.past = null; NV.sup = null; NV.msg = "";
      try { await imReload() } catch (e) { }
      try { if (typeof renderPB === "function") renderPB() } catch (e) { }
      try { if (typeof phAlerts === "function") phAlerts() } catch (e) { }
    }
  } catch (e) { nvMsg(e.message, true) }
  NV.busy = false; nvDraw();
}
document.addEventListener("click", async e => {
  const o = e.target.closest("#nvopen"); if (o) { NV.open = !NV.open; if (NV.open && NV.step === "result" && NV.fromPast) NV.step = "pick"; nvDraw(); if (NV.open) document.getElementById("nvp").scrollIntoView({ block: "nearest" }); return }
  const b = e.target.closest("#nvp [data-nvx]"); if (!b) return;
  const x = b.dataset.nvx;
  if (x === "close") { NV.open = false; NV.step = "pick"; nvDraw() }
  else if (x === "read") nvRead();
  else if (x === "back") { NV.step = "pick"; NV.dry = null; nvDraw() }
  else if (x === "again") { NV.step = "pick"; NV.file = null; NV.data = null; NV.res = null; NV.dry = null; NV.past = null; NV.readers = null; NV.sup = null; nvDraw() }
  else if (x === "apply") nvApply(false);
  else if (x === "dry") nvApply(true);
  else if (x === "cand") { const l = NV.lines[+b.dataset.nvi]; l.name = b.dataset.nvn; nvName(l); l.inc = true; nvDraw() }
  else if (x === "csv") nvCsv();
  else if (x === "vat") {
    const v = Number(String(document.getElementById("nvvat").value).replace(",", ".")); if (!(v > 0 && v < 100)) return nvMsg("Enter the VAT percentage that is included in the prices, for example 21.", true);
    NV.lines.forEach(l => { const p = Number(String(l.price).replace(",", ".")); if (p > 0) l.price = String(Math.round(p / (1 + v / 100) * 10000) / 10000) }); NV.vatDone = true; NV.dry = null; nvMsg("VAT of " + v + "% taken off every price."); nvDraw();
  }
  else if (x === "past") {
    try { const R = await nvApi("GET", "/api/v1/invoices/" + encodeURIComponent(b.dataset.nvid)); NV.res = R; NV.fromPast = true; NV.step = "result"; nvDraw() } catch (er) { nvMsg(er.message, true) }
  }
  else if (x === "aisave" || x === "aiclear") {
    const body = x === "aiclear" ? { ai: { clear: true } } : { ai: { provider: document.getElementById("nvaip").value, model: document.getElementById("nvaim").value } };
    if (x === "aisave") { const k = document.getElementById("nvaik").value.trim(); if (k) body.ai.key = k }
    try { await nvApi("PUT", "/api/v1/invoices/settings", body); NV.setOpen = true; NV.readers = null; nvMsg("Saved."); nvDraw() } catch (er) { nvMsg(er.message, true) }
  }
});
function nvName(l) { const k = String(l.name).trim().toLowerCase(), b = book[k]; l.create = !b; l.old = b ? { price: Number(b.price) || 0, packSize: Number(b.pq) || 0, unit: b.pu || "" } : null; l.via = b ? "chosen" : "none" }
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.id === "nvfile") { NV.file = t.files[0] || null; NV.reader = ""; const r = nvAuto(NV.file); NV.reader = r; document.querySelectorAll('#nvp input[name="nvr"]').forEach(i => { i.checked = i.value === r }); return }
  if (t.name === "nvr") { NV.reader = t.value; return }
  if (t.dataset && t.dataset.nvsort !== undefined) { NV.sort = t.value; nvDraw(); return }
  if (t.id === "nvvendor") { NV.vendor = t.value.trim(); return }
  if (t.id === "nvocr") { try { await nvApi("PUT", "/api/v1/invoices/settings", { ocr: t.checked }); NV.setOpen = true; NV.readers = null; nvDraw(); NV.poll = null; nvPoll() } catch (er) { t.checked = !t.checked; nvMsg(er.message, true) } return }
  const f = t.dataset && t.dataset.nvf, tr = t.closest("tr[data-nvr]"); if (!f || !tr) return;
  const l = NV.lines[+tr.dataset.nvr];
  if (f === "inc") l.inc = t.checked; else if (f === "name") { l.name = t.value; nvName(l); if (l.name.trim() && l.create) l.inc = true } else l[f] = t.value;
  NV.dry = null; nvDraw();
});
document.addEventListener("input", e => {
  const t = e.target, f = t.dataset && t.dataset.nvf, tr = t.closest && t.closest("tr[data-nvr]"); if (!f || !tr || f === "inc" || f === "name") return;
  const l = NV.lines[+tr.dataset.nvr]; l[f] = t.value; const d = tr.querySelector("[data-nvd]"); if (d) d.innerHTML = nvDiff(l);
});
