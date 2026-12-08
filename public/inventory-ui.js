/* Inventory tab: stations, locations, stock, minimums, barcodes, printing, shopping list, and the "Make" panel in recipes.
   Loaded after the main script; uses its helpers ($, esc, key, num, api, showView, me, book, cur, target). */
"use strict";
const IV = { st: [], lo: [], items: [], loaded: false, sel: new Set(), open: new Set(), f: { q: "", st: "", lo: "", ca: "", ve: "", low: false }, step: "", panel: "", msg: "", bad: false, scan: { loc: "", mode: "add", qty: "1" }, unk: null, labels: null, provs: null, low: null, cam: false, sf: { st: "", ve: "", ca: "", q: "" } };
const ivNum = n => String(Math.round(num(n) * 10000) / 10000);
const ivCan = { w: () => me && ["admin", "manager", "cook"].includes(me.role), m: () => me && ["admin", "manager"].includes(me.role), a: () => me && me.role === "admin" };
const ivAutoStep = u => ({ g: 100, ml: 100, each: 1 }[u] || 1);
const ivStationName = id => (IV.st.find(s => s.id === id) || {}).name || "";
const ivLocStation = id => (IV.lo.find(l => l.id === id) || {}).station || "";
function ivMsg(t, bad) { IV.msg = t; IV.bad = !!bad; const m = $("#imsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
function ivBadge(sum) {
  const b = $("#ilb"); if (!b) return;
  const n = sum ? sum.lowCount : 0; b.hidden = !n; b.textContent = n; b.title = n + " ingredient" + (n === 1 ? " is" : "s are") + " below the minimum";
}
function ivScript(src) { return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("Couldn’t load " + src)); document.head.appendChild(s) }) }

/* ---------- data ---------- */
async function ivLoad() {
  const [st, lo] = await Promise.all([api("GET", "/api/v1/inventory/stations"), api("GET", "/api/v1/inventory/locations")]);
  IV.st = st.data; IV.lo = lo.data;
  let items = [], off = 0, r;
  do { r = await api("GET", "/api/v1/inventory?limit=200&offset=" + off); items = items.concat(r.data); off += 200 } while (items.length < r.total && off < 5000);
  IV.items = items; IV.loaded = true; ivBadge(r.summary);
  IV.sel = new Set([...IV.sel].filter(k => items.some(i => i.id === k)));
}
function ivPut(list, sum) {
  list.forEach(n => { const i = IV.items.findIndex(x => x.id === n.id); if (i >= 0) IV.items[i] = n; else IV.items.push(n) });
  if (sum) ivBadge(sum);
}
async function ivInit() {
  for (let i = 0; i < 50 && !me; i++) await new Promise(r => setTimeout(r, 100));
  if (!me) return;
  if (me.role === "cook") $("#il").hidden = false;
  try { const s = await api("GET", "/api/v1/inventory/summary"); ivBadge(s) } catch (e) { }
}
if (window.ME) window.ME.then(() => ivInit()); else ivInit();
document.addEventListener("click", e => { const b = e.target.closest("button"); if (b && b.id === "il") { if (pv !== "iv") showView("iv") } });

/* ---------- filtering ---------- */
function ivView(it) {
  const f = IV.f;
  let lines = it.stock;
  if (f.st) lines = lines.filter(l => l.station === f.st);
  if (f.lo) lines = lines.filter(l => l.location === f.lo);
  const qty = lines.reduce((a, l) => a + l.quantity, 0);
  const sid = f.st || (f.lo && ivLocStation(f.lo)) || "";
  const min = sid ? (it.minimums[sid] || 0) : 0;
  const stTotal = sid ? it.stock.filter(l => l.station === sid).reduce((a, l) => a + l.quantity, 0) : 0;
  const low = sid ? (min > 0 && stTotal < min) : it.low;
  return { lines, qty, sid, min, low };
}
function ivRows() {
  const f = IV.f, q = key(f.q);
  return IV.items.filter(it => {
    if (q && !(key(it.name).includes(q) || it.barcodes.some(b => b.code.includes(q)))) return false;
    if (f.ca && key(it.category) !== key(f.ca)) return false;
    if (f.ve && (f.ve === "-" ? key(it.vendor) : key(it.vendor) !== key(f.ve))) return false;
    if (f.lo && !it.stock.some(l => l.location === f.lo)) return false;
    if (f.st && !(it.stock.some(l => l.station === f.st) || (it.minimums[f.st] || 0) > 0)) return false;
    if (f.low && !ivView(it).low) return false;
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- main render ---------- */
function ivOpts(list, sel, blank) { return (blank != null ? `<option value="">${esc(blank)}</option>` : "") + list.map(([v, t]) => `<option value="${esc(v)}"${v === sel ? " selected" : ""}>${esc(t)}</option>`).join("") }
async function renderIV() {
  const box = $("#iv");
  if (!IV.loaded) { box.innerHTML = `<h2 style="font-size:16px">Inventory</h2><div class="note">Loading…</div>`; try { await ivLoad() } catch (e) { box.innerHTML = `<div class="warn">Couldn’t load the inventory: ${esc(e.message)}</div>`; return } }
  ivDraw();
}
function ivDraw() {
  const box = $("#iv"); if (!box || !IV.loaded) return;
  const keep = document.activeElement && document.activeElement.id;
  box.innerHTML = `<h2 style="font-size:16px;margin-bottom:4px">Inventory</h2>
<div class="note" style="margin:0 0 8px">Stations are the places where food or drinks are prepared, such as the kitchen and the bar. Each has its own locations, stock, minimum levels and shopping list.</div>
<div id="ilowbox">${ivLowBanner()}</div>
<div class="row ibar">
  <label>Station<select id="ist">${ivOpts(IV.st.map(s => [s.id, s.name]), IV.f.st, "All stations")}</select></label>
  <label>Location<select id="ilo">${ivOpts(IV.lo.filter(l => !IV.f.st || l.station === IV.f.st).map(l => [l.id, (IV.f.st ? "" : l.stationName + " · ") + l.name]), IV.f.lo, "All locations")}</select></label>
  <label>Category<select id="ica">${ivOpts(ivCats().map(c => [c, c]), IV.f.ca, "All categories")}</select></label>
  <label class="cost">Vendor<select id="ive">${ivOpts([["-", "(no vendor)"], ...ivVendors().map(v => [v, v])], IV.f.ve, "All vendors")}</select></label>
  <label style="flex:1 1 160px">Search<input id="iqs" value="${esc(IV.f.q)}" placeholder="Name or barcode"></label>
  <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="ilw"${IV.f.low ? " checked" : ""}>Low only</label>
</div>
<div class="row ibar">
  <button id="iscanb"${IV.panel === "scan" ? ' class="on"' : ""}>📷 Scan</button>
  <button id="iaddb" class="iw">+ Add ingredient</button>
  <button id="ishopb">🛒 Shopping list</button>
  <button id="imanb" class="im">⚙ Stations &amp; locations</button>
  <button id="iprovb" class="ia">🔎 Barcode services</button>
</div>
<div id="ipanel">${ivPanel()}</div>
<div id="imsgw"><div id="imsg" class="${IV.bad ? "warn" : "note"}">${esc(IV.msg)}</div></div>
<div id="ilist">${ivList()}</div>
<div id="ipv">${IV.labels ? ivLabelsPanel() : ""}</div>`;
  if (keep) { const el = document.getElementById(keep); if (el && el.matches("input")) { el.focus(); const p = el.value.length; try { el.setSelectionRange(p, p) } catch (e) { } } }
  ivRole();
}
function ivRole() {
  const box = $("#iv"); if (!box) return;
  box.querySelectorAll(".iw").forEach(el => { el.hidden = !ivCan.w() });
  box.querySelectorAll(".im").forEach(el => { el.hidden = !ivCan.m() });
  box.querySelectorAll(".ia").forEach(el => { el.hidden = !ivCan.a() });
}
function ivCats() { const s = new Set(); IV.items.forEach(i => i.category && s.add(i.category)); Object.values(book).forEach(b => b.cat && s.add(b.cat)); return [...s].sort((a, b) => a.localeCompare(b)) }
function ivVendors() { const s = new Set(); IV.items.forEach(i => i.vendor && s.add(i.vendor)); return [...s].sort((a, b) => a.localeCompare(b)) }

function ivLowBanner() {
  const low = IV.items.filter(i => i.low);
  if (!low.length) return IV.items.length ? `<div class="note ok" style="margin:0 0 8px;color:var(--ok)">Everything is at or above its minimum.</div>` : "";
  const rows = low.slice(0, 8).map(i => `${esc(i.name)} (${i.lowStations.map(s => esc(ivStationName(s))).join(", ")})`).join(" · ");
  return `<div class="lowban" role="status"><b>⚠ ${low.length} ingredient${low.length === 1 ? " is" : "s are"} running low</b><div>${rows}${low.length > 8 ? " · …" : ""}</div><button id="ilowb" style="margin-top:6px">Show them</button> <button id="ishopb2" style="margin-top:6px">Shopping list</button></div>`;
}

function ivList() {
  const rows = ivRows(), selN = rows.filter(r => IV.sel.has(r.id)).length;
  if (!IV.items.length) return `<div class="note">Nothing tracked yet. Add a location, then add ingredients to it, or scan a product.</div>`;
  const allSel = rows.length && selN === rows.length;
  const step = IV.step || "";
  const bar = `<div class="selbar"><label style="flex-direction:row;align-items:center;gap:6px;font-size:14px;color:var(--ink)"><input type="checkbox" id="isa"${allSel ? " checked" : ""}${rows.length ? "" : " disabled"}>Select all (${rows.length})</label>
${selN ? `<span class="badge" id="isn">${selN} selected</span>
<label style="flex-direction:row;align-items:center;gap:6px">Step ± <input id="istep" class="sm" inputmode="decimal" value="${esc(step)}" placeholder="auto"></label>
<button id="ibmin" class="im">Set minimum…</button><button id="ibprint">🖨 Print barcodes</button><button id="ibclr">Clear selection</button>` : `<span class="badge">Tick ingredients to change their quantities.</span>`}</div>`;
  const body = rows.map(it => {
    const v = ivView(it), sel = IV.sel.has(it.id), open = IV.open.has(it.id);
    const st = step ? num(step) : ivAutoStep(it.unit);
    const lines = v.lines.length ? v.lines.map(l => sel && ivCan.w()
      ? `<div class="ln"><span class="lnn">${esc((IV.f.st ? "" : l.stationName + " · ") + l.locationName)}</span><span class="qstp"><button data-iminus="${esc(it.id)}|${esc(l.location)}" aria-label="Minus" title="− ${ivNum(st)}">−</button><input data-iset="${esc(it.id)}|${esc(l.location)}" inputmode="decimal" value="${ivNum(l.quantity)}" aria-label="Quantity in ${esc(l.locationName)}"><button data-iplus="${esc(it.id)}|${esc(l.location)}" aria-label="Plus" title="+ ${ivNum(st)}">+</button></span><span class="badge">${esc(it.unit)}</span></div>`
      : `<div class="ln"><span class="lnn">${esc((IV.f.st ? "" : l.stationName + " · ") + l.locationName)}</span><b>${ivNum(l.quantity)}</b> <span class="badge">${esc(it.unit)}</span></div>`).join("")
      : `<div class="badge">Not stored anywhere yet</div>`;
    const mins = Object.entries(it.minimums).map(([s, m]) => (IV.f.st ? "" : esc(ivStationName(s)) + " ") + ivNum(m)).join(" · ");
    const flag = v.low ? `<span class="lowb">⚠ Low</span>` : (v.min || Object.keys(it.minimums).length) ? `<span class="okb">OK</span>` : `<span class="badge">–</span>`;
    return `<tr class="${v.low ? "islow" : ""}${sel ? " issel" : ""}">
<td data-l=""><input type="checkbox" data-isel="${esc(it.id)}"${sel ? " checked" : ""} aria-label="Select ${esc(it.name)}"></td>
<td class="wide"><b>${esc(it.name)}</b>${it.inPriceList ? "" : ` <span class="warn" style="margin:0">not in price list</span>`}<div class="badge">${esc(it.category)}${it.vendor ? (it.category ? " · " : "") + esc(it.vendor) : ""}</div></td>
<td class="wide">${lines}</td>
<td class="out">${ivNum(v.qty)} ${esc(it.unit)}</td>
<td class="out">${mins || "–"}</td>
<td class="out">${flag}</td>
<td><button data-iex="${esc(it.id)}" aria-expanded="${open}">${open ? "Less" : "More"}</button></td></tr>${open ? `<tr class="iex"><td class="wide" colspan="7">${ivDetail(it)}</td></tr>` : ""}`;
  }).join("");
  return bar + (rows.length ? `<div class="scroll"><table class="itab" style="min-width:760px"><thead><tr><th><span class="sr">Actions</span></th><th>Ingredient</th><th>Stock</th><th>Total</th><th>Minimum</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${body}</tbody></table></div>` : `<div class="note">No ingredient matches these filters.</div>`);
}
function ivDetail(it) {
  const m = ivCan.m();
  const mins = IV.st.map(s => `<label>Minimum in ${esc(s.name)} (${esc(it.unit)})<input class="sm im" data-imin="${esc(it.id)}|${esc(s.id)}" inputmode="decimal" value="${it.minimums[s.id] ? ivNum(it.minimums[s.id]) : ""}" placeholder="0"${m ? "" : " disabled"}></label>`).join("");
  const codes = it.barcodes.length ? it.barcodes.map(b => `<span class="chip">${esc(b.code)}${b.internal ? " · in-store" : ""}${ivCan.w() ? ` <button class="del" data-icdel="${esc(b.code)}" aria-label="Remove barcode ${esc(b.code)}">×</button>` : ""}</span>`).join(" ") : `<span class="badge">No barcode yet</span>`;
  return `<div class="row" style="margin:4px 0">${mins}
<label class="im">Counted in<select data-iunit="${esc(it.id)}">${Object.keys(U).map(u => `<option${u === it.unit ? " selected" : ""}>${esc(u)}</option>`).join("")}</select></label></div>
<div class="row" style="margin:4px 0"><div>Barcodes: ${codes}</div></div>
<div class="row" style="margin:4px 0"><button data-igen="${esc(it.id)}" class="iw">Create my own barcode</button><button data-iprint1="${esc(it.id)}">🖨 Print label</button><button data-iloc="${esc(it.id)}" class="iw">Add to another location</button><button class="del im" data-iuntrack="${esc(it.id)}">Stop tracking</button></div>`;
}

/* ---------- panels ---------- */
function ivPanel() {
  const p = IV.panel;
  if (p === "scan") return ivScanPanel();
  if (p === "add") return ivAddPanel();
  if (p === "man") return ivManPanel();
  if (p === "shop") return ivShopPanel();
  if (p === "prov") return ivProvPanel();
  if (p === "min") return ivMinPanel();
  return "";
}
function ivLocOpts(sel) { return ivOpts(IV.lo.map(l => [l.id, l.stationName + " · " + l.name]), sel, IV.lo.length ? "Choose a location" : "Add a location first") }
function ivScanPanel() {
  const s = IV.scan, u = IV.unk;
  return `<div class="ipan"><h3>Scan a barcode</h3>
<div class="row"><label>Put it in<select id="isl">${ivLocOpts(s.loc || IV.f.lo)}</select></label>
<label>Action<select id="ism"><option value="add"${s.mode === "add" ? " selected" : ""}>Add to stock</option><option value="remove"${s.mode === "remove" ? " selected" : ""}>Remove from stock</option><option value="set"${s.mode === "set" ? " selected" : ""}>Set count to</option></select></label>
<label>Quantity per scan<input id="isq" class="sm" inputmode="decimal" value="${esc(s.qty)}"></label></div>
<div class="row"><label style="flex:1 1 220px">Barcode (a USB or Bluetooth scanner types it for you)<input id="icode" inputmode="numeric" autocomplete="off" placeholder="Scan or type, then Enter"></label><button id="icodego" class="pri">Look up / apply</button>
<button id="icam">${IV.cam ? "Stop camera" : "Use camera"}</button><button id="iphoto">From photo…</button><input type="file" id="iphotof" accept="image/*" hidden></div>
<video id="ivid" playsinline muted${IV.cam ? "" : " hidden"}></video>
<div class="note">The camera needs a secure address (https, or localhost). If it is blocked, use a scanner, type the number, or choose a photo.</div>
<div id="iscanres">${u ? ivUnknown(u) : ""}</div></div>`;
}
function ivUnknown(u) {
  const p = u.product, from = u.source ? (u.provider || u.source) : "";
  const tried = (u.tried || []).map(t => `${esc(t.provider)}: ${esc(t.result)}${t.error ? " (" + esc(t.error) + ")" : ""}`).join(" · ");
  const known = u.found ? `<div class="okb">Found online${from ? " (" + esc(from) + ")" : ""}: <b>${esc(p.name)}</b>${p.brand ? " · " + esc(p.brand) : ""}${p.sizeText ? " · " + esc(p.sizeText) : ""}</div>` : `<div class="warn" style="margin:0">Barcode ${esc(u.code)} wasn’t found in the barcode databases${tried ? " (" + tried + ")" : ""}. You can still link it to an ingredient or create the ingredient yourself.</div>`;
  const d = p || {};
  return `<div class="unk"><div class="badge">Unknown barcode <b>${esc(u.code)}</b></div>${known}
<div class="row"><label style="flex:1 1 220px">Link to an existing ingredient<input id="ulink" list="ik" placeholder="Start typing a name"></label><button id="ulinkb" class="pri">Link and apply</button></div>
${ivCan.m() ? `<div class="note" style="margin-top:0">…or create a new ingredient with this barcode:</div>
<div class="row"><label style="flex:1 1 200px">Name<input id="un" value="${esc(d.name || "")}"></label><label>Category<input id="uc" value="${esc(d.category || "")}" list="ck"></label><label>Vendor<input id="uv" list="vk"></label>
<label>Price paid<input id="up" class="sm" inputmode="decimal"></label><label>Pack size<input id="uq" class="sm" inputmode="decimal" value="${d.packSize ? esc(d.packSize) : ""}"></label><label>Unit<select id="uu">${Object.keys(U).map(x => `<option${x === (d.unit || "kg") ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
<button id="ucreate" class="pri">Create and apply</button></div>` : `<div class="note">Ask a manager to create new ingredients.</div>`}</div>`;
}
function ivAddPanel() {
  return `<div class="ipan"><h3>Add an ingredient to a location</h3>
<div class="row"><label style="flex:1 1 220px">Ingredient<input id="aing" list="ik" placeholder="Start typing a name"></label><label>Location<select id="aloc">${ivLocOpts(IV.f.lo)}</select></label><label>Quantity<input id="aqty" class="sm" inputmode="decimal" value="0"></label><label class="im">Minimum<input id="amin" class="sm im" inputmode="decimal" placeholder="optional"></label><button id="aok" class="pri">Add</button></div>
<div class="note">The ingredient must be in the price list. The unit starts as the ingredient’s price unit; change it under “More”. The minimum applies to the whole station of this location.</div></div>`;
}
function ivManPanel() {
  const sts = IV.st.map(s => `<div class="gm"><input data-sn="${esc(s.id)}" value="${esc(s.name)}" aria-label="Station name"><span class="badge">${s.locations} location${s.locations === 1 ? "" : "s"}</span><button class="del" data-stdel="${esc(s.id)}" title="Delete the station">×</button></div>
${IV.lo.filter(l => l.station === s.id).map(l => `<div class="gm" style="margin-left:18px"><input data-ln="${esc(l.id)}" value="${esc(l.name)}" aria-label="Location name"><select data-lst="${esc(l.id)}">${ivOpts(IV.st.map(x => [x.id, x.name]), l.station)}</select><button class="del" data-ldel="${esc(l.id)}" title="Delete the location">×</button></div>`).join("")}`).join("");
  return `<div class="ipan"><h3>Stations &amp; locations</h3>${sts}
<div class="row"><label>New station<input id="nsn" placeholder="e.g. Bar"></label><button id="nsa">Add station</button>
<label>New location<input id="nln" placeholder="e.g. Walk-in fridge"></label><label>In station<select id="nls">${ivOpts(IV.st.map(s => [s.id, s.name]), IV.f.st)}</select></label><button id="nla">Add location</button></div>
<div class="note">A location is a real shelf, fridge or room. Different stations don’t have to share vendors or orders: minimums and the shopping list are per station.</div></div>`;
}
function ivMinPanel() {
  return `<div class="ipan"><h3>Minimum for ${IV.sel.size} selected ingredient${IV.sel.size === 1 ? "" : "s"}</h3>
<div class="row"><label>Station<select id="bmst">${ivOpts(IV.st.map(s => [s.id, s.name]), IV.f.st || (IV.st[0] || {}).id)}</select></label><label>Minimum (in each item’s own unit)<input id="bmv" class="sm" inputmode="decimal" placeholder="0 clears"></label><button id="bmok" class="pri">Apply</button></div></div>`;
}
async function ivShopLoad() { IV.low = await api("GET", "/api/v1/inventory/low") }
function ivShopRows() {
  const L = IV.low, f = IV.sf, q = key(f.q); if (!L) return [];
  return L.data.filter(r => (!f.st || r.station === f.st) && (!f.ve || (f.ve === "-" ? !r.vendor : r.vendor === f.ve)) && (!f.ca || (f.ca === "-" ? !r.category : r.category === f.ca)) && (!q || key(r.name).includes(q)));
}
function ivShopGroups(rows) {
  const gs = [];
  rows.forEach(r => { let g = gs.find(x => x.station === r.station && x.vendor === (r.vendor || "")); if (!g) gs.push(g = { station: r.station, stationName: r.stationName, vendor: r.vendor || "", items: [] }); g.items.push(r) });
  return gs;
}
function ivShopResults() {
  const rows = ivShopRows(), L = IV.low;
  if (!rows.length) return `<div class="note">No ingredient on the list matches these filters.</div>`;
  const byStation = {};
  ivShopGroups(rows).forEach(g => { (byStation[g.stationName] = byStation[g.stationName] || []).push(g) });
  return `<div class="note" style="margin-top:0">${rows.length === L.count ? `${rows.length} item${rows.length === 1 ? "" : "s"}` : `${rows.length} of ${L.count} items`}</div>` + Object.entries(byStation).map(([sn, gs]) =>
    `<h4 class="sh">${esc(sn)}</h4>` + gs.map(g => `<div class="shv"><b>${esc(g.vendor || "No vendor")}</b><ul>${g.items.map(i => `<li>${esc(i.name)}: <b>${ivNum(i.toOrder)} ${esc(i.unit)}</b> <span class="badge">(have ${ivNum(i.quantity)}, minimum ${ivNum(i.minimum)})</span></li>`).join("")}</ul></div>`).join("")).join("");
}
function ivShopPanel() {
  const L = IV.low;
  if (!L) return `<div class="ipan"><h3>Shopping list</h3><div class="note">Loading…</div></div>`;
  if (!L.count) return `<div class="ipan"><h3>Shopping list</h3><div class="note" style="color:var(--ok)">Nothing is below its minimum.</div></div>`;
  const f = IV.sf, uniq = a => [...new Set(a)].sort((x, y) => x.localeCompare(y));
  const sts = [], seen = new Set(); L.data.forEach(r => { if (!seen.has(r.station)) { seen.add(r.station); sts.push([r.station, r.stationName]) } });
  const vens = uniq(L.data.map(r => r.vendor).filter(Boolean)), cats = uniq(L.data.map(r => r.category).filter(Boolean));
  const hasV = L.data.some(r => "vendor" in r);
  return `<div class="ipan"><h3>Shopping list</h3><div class="note" style="margin-top:0">Quantities needed to get back to each station’s minimum, grouped by station and vendor. Copy and Print use the filters below.</div>
<div class="row" id="shf"><label>Station<select id="shst">${ivOpts(sts, f.st, "All stations")}</select></label>
${hasV ? `<label>Vendor<select id="shve">${ivOpts([["-", "(no vendor)"], ...vens.map(v => [v, v])], f.ve, "All vendors")}</select></label>` : ""}
<label>Category<select id="shca">${ivOpts([["-", "(no category)"], ...cats.map(c => [c, c])], f.ca, "All categories")}</select></label>
<label style="flex:1 1 140px">Search<input id="shq" value="${esc(f.q)}" placeholder="Name"></label><button id="shclr">Clear filters</button></div>
<div id="shres">${ivShopResults()}</div>
<div class="row"><button id="shcopy">Copy as text</button><button id="shprint">🖨 Print</button></div></div>`;
}
function ivShopText() {
  const L = IV.low; if (!L) return "";
  const out = []; let last = "";
  ivShopGroups(ivShopRows()).forEach(g => { if (g.stationName !== last) { out.push((out.length ? "\n" : "") + g.stationName.toUpperCase()); last = g.stationName } out.push((g.vendor || "No vendor") + ":"); g.items.forEach(i => out.push(`  - ${i.name}: ${ivNum(i.toOrder)} ${i.unit}`)) });
  return out.join("\n");
}
async function ivProvLoad() { IV.provs = (await api("GET", "/api/v1/inventory/providers")).data }
function ivProvPanel() {
  const P = IV.provs;
  if (!P) return `<div class="ipan"><h3>Barcode services</h3><div class="note">Loading…</div></div>`;
  const rows = P.map(p => `<div class="prov" data-pid="${esc(p.id)}"><label style="flex-direction:row;align-items:center;gap:8px;font-size:14px;color:var(--ink)"><input type="checkbox" data-pen${p.enabled ? " checked" : ""}><b>${esc(p.name)}</b></label><div class="note" style="margin:0">${esc(p.note)}${p.site ? ` (${esc(p.site)})` : ""}</div><div class="row" style="margin:0"><button data-ptest="${esc(p.id)}">Test this service</button><span class="note" style="margin:0" data-ptres role="status"></span></div>
${"key" in p ? `<label>API key${p.needsKey ? "" : " (optional)"}<input data-pkey value="${esc(p.key)}" autocomplete="off" placeholder="${p.keySet ? "" : "not set"}"></label>` : ""}
${p.id === "custom" ? `<label>Address with {code} where the barcode goes<input data-purl value="${esc(p.url)}" placeholder="https://example.com/api/items/{code}"></label>
<div class="row" style="margin:0"><label>Header name (optional)<input data-phn value="${esc(p.headerName)}" placeholder="Authorization"></label><label>Header value<input data-phv value="${esc(p.headerValue)}" autocomplete="off"></label></div>
<div class="note" style="margin:0">Where in the JSON answer to find each field, e.g. <code>product.title</code> or <code>items[0].name</code>:</div>
<div class="row" style="margin:0">${["name", "brand", "size", "category", "image"].map(f => `<label>${f}<input data-pmap="${f}" value="${esc((p.map || {})[f] || "")}"></label>`).join("")}</div>` : ""}</div>`).join("");
  return `<div class="ipan"><h3>Barcode services</h3><div class="note" style="margin-top:0">Unknown barcodes are looked up here, in this order, until one knows the product. Keys are stored on the server and never shown again in full. Environment variables UPCITEMDB_KEY, GOUPC_KEY and BARCODELOOKUP_KEY also work.</div>${rows}
<div class="row"><button id="provsave" class="pri">Save</button><label>Test a barcode<input id="provt" inputmode="numeric" placeholder="e.g. 3017620422003"></label><button id="provtest">Test lookup</button></div><div id="provres" class="note"></div></div>`;
}
function ivLabelsPanel() {
  const L = IV.labels;
  return `<div class="ipan"><h3>Barcode labels</h3><div class="row"><label>Copies of each<input id="lcopies" class="sm" inputmode="numeric" value="${esc(L.copies)}"></label><button id="lprint" class="pri">🖨 Print</button><button id="lclose">Close</button></div>
<div class="labels" id="ilabels">${L.html}</div><div class="note">Labels print black on white. Scan them with the camera or any barcode scanner.</div></div>`;
}

/* ---------- barcode drawing ---------- */
function ivFormat(code) {
  if (/^\d{13}$/.test(code)) return "EAN13"; if (/^\d{12}$/.test(code)) return "UPC"; if (/^\d{8}$/.test(code)) return "EAN8"; return "CODE128";
}
async function ivBuildLabels(keys, copies) {
  if (!window.JsBarcode) await ivScript("/vendor/JsBarcode.all.min.js");
  const made = [];
  for (const k of keys) {
    let it = IV.items.find(x => x.id === k);
    if (it && !it.barcodes.length) { const r = await api("POST", "/api/v1/inventory/barcodes", { item: k }); const n = await api("GET", "/api/v1/inventory/items/" + encodeURIComponent(k)); ivPut([n]); it = n; made.push(r.code) }
  }
  let html = "";
  for (const k of keys) {
    const it = IV.items.find(x => x.id === k); if (!it) continue;
    const bc = it.barcodes.find(b => !b.internal) || it.barcodes[0]; if (!bc) continue;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    try { JsBarcode(svg, bc.code, { format: ivFormat(bc.code), displayValue: true, height: 54, width: 2, margin: 6, fontSize: 14, background: "#ffffff", lineColor: "#000000" }) }
    catch (e) { JsBarcode(svg, bc.code, { format: "CODE128", displayValue: true, height: 54, width: 2, margin: 6, fontSize: 14 }) }
    for (let c = 0; c < copies; c++) html += `<div class="lab"><div class="labn">${esc(it.name)}</div>${svg.outerHTML}</div>`;
  }
  return { html, made };
}
async function ivShowLabels(keys, copies) {
  copies = Math.max(1, Math.min(50, Math.floor(num(copies)) || 1));
  const r = await ivBuildLabels(keys, copies);
  IV.labels = { keys, copies, html: r.html };
  ivMsg(r.made.length ? `Created ${r.made.length} in-store barcode${r.made.length === 1 ? "" : "s"} for ingredients that had none.` : "");
  ivDraw(); const el = $("#ipv"); if (el) el.scrollIntoView({ block: "nearest" });
}

/* ---------- mutations ---------- */
async function ivAdjust(changes) {
  try {
    const r = await api("POST", "/api/v1/inventory/adjust", { changes });
    ivPut(r.data, r.summary); return true;
  } catch (e) { ivMsg(e.message, true); return false }
}
async function ivApplyScan(code) {
  const s = IV.scan;
  if (!s.loc) { ivMsg("Choose a location first.", true); return }
  try {
    const r = await api("POST", "/api/v1/inventory/scan", { code, location: s.loc, mode: s.mode, quantity: num(s.qty) || 1 });
    if (r.known) {
      ivPut([r.item], r.summary); IV.unk = null;
      const c = r.change, sign = c.delta >= 0 ? "+" : "";
      ivMsg(`${r.item.name}: ${sign}${ivNum(c.delta)} ${r.item.unit} → now ${ivNum(c.after)} in ${(IV.lo.find(l => l.id === c.location) || {}).name || ""}${r.item.low ? " (below minimum)" : ""}`, false);
    } else { IV.unk = { code, found: r.found, product: r.product, source: r.source, tried: r.tried }; ivMsg("") }
  } catch (e) { ivMsg(e.message, true) }
  ivRefresh();
  const c = $("#icode"); if (c) { c.value = ""; if (!IV.cam) c.focus() }
}
/* redraw only what a scan changes, so a running camera view isn't torn down */
function ivRefresh() {
  const set = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h };
  set("ilist", ivList()); set("ilowbox", ivLowBanner()); set("iscanres", IV.unk ? ivUnknown(IV.unk) : "");
  const m = $("#imsg"); if (m) { m.textContent = IV.msg; m.className = IV.bad ? "warn" : "note" }
  ivRole();
}
let ivCamReader = null, ivLast = { c: "", t: 0 };
async function ivCamStop() { try { if (ivCamReader) ivCamReader.reset() } catch (e) { } ivCamReader = null; IV.cam = false }
async function ivCamStart() {
  try {
    if (!window.ZXing) await ivScript("/vendor/zxing.min.js");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("This browser or address doesn’t allow camera access. Use https, or type the number.");
    IV.cam = true; ivDraw();
    ivCamReader = new ZXing.BrowserMultiFormatReader();
    await ivCamReader.decodeFromVideoDevice(null, "ivid", (res) => {
      if (!res) return;
      const code = res.getText(), now = Date.now();
      if (code === ivLast.c && now - ivLast.t < 2500) return;
      ivLast = { c: code, t: now }; ivApplyScan(code);
    });
  } catch (e) { await ivCamStop(); ivMsg("Camera: " + (e.message || e), true); ivDraw() }
}
async function ivPhoto(file) {
  try {
    if (!window.ZXing) await ivScript("/vendor/zxing.min.js");
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file) });
    const res = await new ZXing.BrowserMultiFormatReader().decodeFromImageUrl(url);
    await ivApplyScan(res.getText());
  } catch (e) { ivMsg("No barcode found in that photo. Try a sharper, closer picture.", true) }
}
function ivRead(id) { const el = document.getElementById(id); return el ? el.value.trim() : "" }
window.invRename = (from, to) => { if (me && ["admin", "manager"].includes(me.role)) api("POST", "/api/v1/inventory/rename", { from, to }).then(() => { IV.loaded = false }).catch(() => { }) };

/* ---------- events ---------- */
document.addEventListener("input", e => {
  const t = e.target;
  if (t.id === "shq") { IV.sf.q = t.value; const r = $("#shres"); if (r) r.innerHTML = ivShopResults(); return }
  if (t.id === "iqs") { IV.f.q = t.value; const l = $("#ilist"); if (l) l.innerHTML = ivList(); ivRole() }
});
document.addEventListener("change", async e => {
  const t = e.target, d = t.dataset;
  if (!t.closest("#iv")) return;
  if (t.id === "shst" || t.id === "shve" || t.id === "shca") { IV.sf[{ shst: "st", shve: "ve", shca: "ca" }[t.id]] = t.value; const r = $("#shres"); if (r) r.innerHTML = ivShopResults(); return }
  if (t.id === "ist") { IV.f.st = t.value; if (IV.f.lo && t.value && ivLocStation(IV.f.lo) !== t.value) IV.f.lo = ""; ivDraw(); return }
  if (t.id === "ilo") { IV.f.lo = t.value; if (t.value) IV.f.st = ""; ivDraw(); return }
  if (t.id === "ica") { IV.f.ca = t.value; ivDraw(); return }
  if (t.id === "ive") { IV.f.ve = t.value; ivDraw(); return }
  if (t.id === "ilw") { IV.f.low = t.checked; ivDraw(); return }
  if (t.id === "isa") { const rows = ivRows(); if (t.checked) rows.forEach(r => IV.sel.add(r.id)); else rows.forEach(r => IV.sel.delete(r.id)); ivDraw(); return }
  if (d.isel != null) { if (t.checked) IV.sel.add(d.isel); else IV.sel.delete(d.isel); ivDraw(); return }
  if (t.id === "istep") { IV.step = t.value.trim(); ivDraw(); return }
  if (t.id === "isl") IV.scan.loc = t.value; if (t.id === "ism") IV.scan.mode = t.value; if (t.id === "isq") IV.scan.qty = t.value;
  if (t.id === "iphotof" && t.files[0]) { await ivPhoto(t.files[0]); t.value = ""; return }
  if (d.iset != null) {
    const [k, l] = d.iset.split("|"), v = t.value.trim();
    if (!/^-?\d*[.,]?\d+$/.test(v) || num(v) < 0) { ivMsg("Enter a quantity of 0 or more.", true); ivDraw(); return }
    if (await ivAdjust([{ item: k, location: l, set: num(v) }])) ivMsg(""); ivDraw(); return
  }
  if (d.imin != null) {
    const [k, s] = d.imin.split("|"), v = t.value.trim() || "0";
    try { const r = await api("PATCH", "/api/v1/inventory/items/" + encodeURIComponent(k), { station: s, minimum: num(v) }); ivPut([r]); const sm = await api("GET", "/api/v1/inventory/summary"); ivBadge(sm); ivMsg("Saved the minimum for " + r.name + ".") } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return
  }
  if (d.iunit != null) {
    try { const r = await api("PATCH", "/api/v1/inventory/items/" + encodeURIComponent(d.iunit), { unit: t.value }); ivPut([r]); ivMsg("") } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return
  }
  if (d.sn != null || d.ln != null || d.lst != null) {
    try {
      if (d.sn != null) await api("PATCH", "/api/v1/inventory/stations/" + d.sn, { name: t.value });
      else await api("PATCH", "/api/v1/inventory/locations/" + (d.ln || d.lst), d.ln != null ? { name: t.value } : { station: t.value });
      await ivLoad(); ivMsg("Saved.");
    } catch (x) { ivMsg(x.message, true); await ivLoad() }
    ivDraw(); return
  }
});
document.addEventListener("keydown", e => {
  if (e.target.id === "icode" && e.key === "Enter") { e.preventDefault(); const c = e.target.value.trim(); if (c) ivApplyScan(c) }
  else if (e.target.dataset && e.target.dataset.iset != null && e.key === "Enter") e.target.blur();
});
document.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || !b.closest("#iv")) return;
  const d = b.dataset, id = b.id;
  const step = it => (IV.step ? num(IV.step) : ivAutoStep((IV.items.find(x => x.id === it) || {}).unit)) || 1;
  if (d.iminus != null || d.iplus != null) {
    const [k, l] = (d.iminus || d.iplus).split("|"), s = step(k);
    if (await ivAdjust([{ item: k, location: l, delta: d.iminus != null ? -s : s }])) ivMsg(""); ivDraw(); return;
  }
  if (id === "iscanb") { IV.panel = IV.panel === "scan" ? "" : "scan"; if (IV.panel !== "scan") await ivCamStop(); ivDraw(); return }
  if (id === "iaddb") { IV.panel = IV.panel === "add" ? "" : "add"; ivDraw(); return }
  if (id === "imanb") { IV.panel = IV.panel === "man" ? "" : "man"; ivDraw(); return }
  if (id === "ishopb" || id === "ishopb2") { if (IV.panel === "shop" && id === "ishopb") IV.panel = ""; else { IV.panel = "shop"; IV.low = null; ivDraw(); try { await ivShopLoad() } catch (x) { ivMsg(x.message, true) } } ivDraw(); return }
  if (id === "iprovb") { if (IV.panel === "prov") IV.panel = ""; else { IV.panel = "prov"; IV.provs = null; ivDraw(); try { await ivProvLoad() } catch (x) { ivMsg(x.message, true) } } ivDraw(); return }
  if (id === "ilowb") { IV.f.low = true; ivDraw(); return }
  if (id === "ibclr") { IV.sel.clear(); ivDraw(); return }
  if (id === "ibmin") { IV.panel = "min"; ivDraw(); return }
  if (id === "bmok") {
    const v = ivRead("bmv"), s = ivRead("bmst"); if (!/^\d*[.,]?\d+$/.test(v || "0")) { ivMsg("Enter a minimum of 0 or more.", true); return }
    try { const r = await api("POST", "/api/v1/inventory/items/bulk", { items: [...IV.sel], station: s, minimum: num(v) }); ivPut(r.data, r.summary); IV.panel = ""; ivMsg(`Minimum set for ${r.data.length} ingredient${r.data.length === 1 ? "" : "s"} in ${ivStationName(s)}.`) } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return;
  }
  if (id === "ibprint") { try { await ivShowLabels([...IV.sel], 1) } catch (x) { ivMsg(x.message, true) } return }
  if (d.iprint1 != null) { try { await ivShowLabels([d.iprint1], 1) } catch (x) { ivMsg(x.message, true) } return }
  if (id === "lclose") { IV.labels = null; ivDraw(); return }
  if (id === "lprint") {
    const c = ivRead("lcopies"); await ivShowLabels(IV.labels.keys, c);
    let pr = $("#iprint"); if (!pr) { pr = document.createElement("div"); pr.id = "iprint"; document.body.appendChild(pr) }
    pr.innerHTML = `<div class="labels">${IV.labels.html}</div>`; document.body.classList.add("pr-on");
    setTimeout(() => { window.print(); setTimeout(() => document.body.classList.remove("pr-on"), 500) }, 50); return;
  }
  if (id === "shclr") { IV.sf = { st: "", ve: "", ca: "", q: "" }; ivDraw(); return }
  if (id === "shcopy") { try { await navigator.clipboard.writeText(ivShopText()); ivMsg("Copied.") } catch (x) { ivMsg("Couldn’t copy. Use Print instead.", true) } return }
  if (id === "shprint") {
    let pr = $("#iprint"); if (!pr) { pr = document.createElement("div"); pr.id = "iprint"; document.body.appendChild(pr) }
    pr.innerHTML = `<pre class="shtxt">${esc(ivShopText())}</pre>`; document.body.classList.add("pr-on");
    setTimeout(() => { window.print(); setTimeout(() => document.body.classList.remove("pr-on"), 500) }, 50); return;
  }
  if (d.iex != null) { if (IV.open.has(d.iex)) IV.open.delete(d.iex); else IV.open.add(d.iex); ivDraw(); return }
  if (d.igen != null) {
    try { const r = await api("POST", "/api/v1/inventory/barcodes", { item: d.igen }); const n = await api("GET", "/api/v1/inventory/items/" + encodeURIComponent(d.igen)); ivPut([n]); ivMsg("Created barcode " + r.code + ".") } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return;
  }
  if (d.icdel != null) {
    try { await api("DELETE", "/api/v1/inventory/barcodes/" + encodeURIComponent(d.icdel)); await ivLoad(); ivMsg("Removed the barcode.") } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return;
  }
  if (d.iuntrack != null) {
    if (pArm !== "iu" + d.iuntrack) { pArm = "iu" + d.iuntrack; b.textContent = "Sure?"; return }
    pArm = null;
    try { await api("DELETE", "/api/v1/inventory/items/" + encodeURIComponent(d.iuntrack)); IV.sel.delete(d.iuntrack); IV.open.delete(d.iuntrack); await ivLoad(); ivMsg("Stopped tracking it.") } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return;
  }
  if (d.iloc != null) { IV.panel = "add"; ivDraw(); const a = $("#aing"); if (a) { a.value = (IV.items.find(x => x.id === d.iloc) || {}).name || ""; $("#aqty").focus() } return }
  if (id === "aok") {
    const name = ivRead("aing"), loc = ivRead("aloc"), q = ivRead("aqty") || "0", mn = ivRead("amin");
    if (!name) { ivMsg("Choose an ingredient.", true); return } if (!loc) { ivMsg("Choose a location.", true); return }
    if (!/^\d*[.,]?\d+$/.test(q)) { ivMsg("Quantity must be 0 or more.", true); return }
    const k = key(name); if (!book[k]) { ivMsg(`“${name}” isn’t in the price list. Add it there first.`, true); return }
    const ex = IV.items.find(x => x.id === k), cur0 = ex ? (ex.stock.find(l => l.location === loc) || {}).quantity : null;
    if (await ivAdjust([{ item: k, location: loc, set: (cur0 || 0) + num(q) }])) {
      if (mn && ivCan.m()) { try { const r = await api("PATCH", "/api/v1/inventory/items/" + encodeURIComponent(k), { station: ivLocStation(loc), minimum: num(mn) }); ivPut([r]) } catch (x) { ivMsg(x.message, true) } }
      const sm = await api("GET", "/api/v1/inventory/summary"); ivBadge(sm);
      if (!$("#imsg") || !IV.bad) ivMsg(`Added ${book[k].n} to ${(IV.lo.find(l => l.id === loc) || {}).name}.`);
    }
    ivDraw(); return;
  }
  if (id === "nsa") { try { await api("POST", "/api/v1/inventory/stations", { name: ivRead("nsn") }); await ivLoad(); ivMsg("Station added.") } catch (x) { ivMsg(x.message, true) } ivDraw(); return }
  if (id === "nla") { try { await api("POST", "/api/v1/inventory/locations", { name: ivRead("nln"), station: ivRead("nls") }); await ivLoad(); ivMsg("Location added.") } catch (x) { ivMsg(x.message, true) } ivDraw(); return }
  if (d.stdel != null || d.ldel != null) {
    const tag = "d" + (d.stdel || d.ldel); if (pArm !== tag) { pArm = tag; b.textContent = "Sure?"; return } pArm = null;
    try {
      if (d.stdel != null) await api("DELETE", "/api/v1/inventory/stations/" + d.stdel); else await api("DELETE", "/api/v1/inventory/locations/" + d.ldel);
      if (IV.f.st === d.stdel) IV.f.st = ""; if (IV.f.lo === d.ldel) IV.f.lo = ""; await ivLoad(); ivMsg("Deleted.");
    } catch (x) { ivMsg(x.status === 409 && d.ldel != null ? x.message + " Remove its stock first." : x.message, true) }
    ivDraw(); return;
  }
  if (id === "icam") { if (IV.cam) { await ivCamStop(); ivDraw() } else await ivCamStart(); return }
  if (id === "iphoto") { $("#iphotof").click(); return }
  if (id === "icodego") { const c = ivRead("icode"); if (c) ivApplyScan(c); return }
  if (id === "ulinkb" || id === "ucreate") {
    const u = IV.unk; if (!u) return;
    try {
      let body;
      if (id === "ulinkb") {
        const n = ivRead("ulink"), k = key(n); if (!k || !book[k]) { ivMsg("Choose an ingredient from the price list.", true); return }
        body = { code: u.code, item: k };
      } else {
        const name = ivRead("un"); if (!name) { ivMsg("Give the ingredient a name.", true); return }
        body = { code: u.code, create: { name, category: ivRead("uc"), vendor: ivRead("uv"), price: ivRead("up").replace(",", "."), packSize: ivRead("uq").replace(",", "."), unit: ivRead("uu") } };
      }
      const r = await api("POST", "/api/v1/inventory/barcodes", body);
      if (r.createdIngredient) {
        /* keep the page's own copy of the price list in step, or its next save would drop the new ingredient */
        const g = await api("GET", "/api/v1/ingredients/" + encodeURIComponent(key(r.createdIngredient)));
        book[g.id] = { n: g.name, price: String(g.price), pq: String(g.packSize), pu: g.unit, cat: g.category || "", vendor: g.vendor || "", sku: g.sku || "" }; PB0.book[g.id] = clone(book[g.id]); /* the server created it: not a change of ours */
        if (g.vendor && !vendors[key(g.vendor)]) vendors[key(g.vendor)] = { n: g.vendor };
        if (typeof renderDl === "function") renderDl();
      }
      IV.unk = null; await ivApplyScan(u.code);
    } catch (x) { ivMsg(x.message, true) }
    return;
  }
  const pt = e.target.closest("button[data-ptest]");
  if (pt) {
    const el = pt.closest(".prov"), out = el.querySelector("[data-ptres]"), body = {}; out.textContent = "Testing…";
    const k = el.querySelector("[data-pkey]"); if (k) body.key = k.value;
    if (el.dataset.pid === "custom") { body.url = el.querySelector("[data-purl]").value; body.headerName = el.querySelector("[data-phn]").value; body.headerValue = el.querySelector("[data-phv]").value; body.map = {}; el.querySelectorAll("[data-pmap]").forEach(i => { body.map[i.dataset.pmap] = i.value }) }
    try { const r = await api("POST", "/api/v1/inventory/providers/" + encodeURIComponent(el.dataset.pid) + "/test", body); out.textContent = r.ok ? `Answered in ${r.ms} ms${r.found ? " and knew the test product" : " (the test product was not found, which is fine for some services)"}.` : `Failed after ${r.ms} ms: ${r.error}` } catch (x) { out.textContent = x.message }
    return;
  }
  if (id === "provsave" || id === "provtest") {
    if (id === "provtest") {
      const c = ivRead("provt"); if (!c) return; $("#provres").textContent = "Looking up…";
      try { const r = await api("GET", "/api/v1/inventory/lookup/" + encodeURIComponent(c)); $("#provres").textContent = r.known ? "That barcode is already linked to " + r.name + "." : r.found ? `Found: ${r.product.name}${r.product.brand ? " · " + r.product.brand : ""}${r.product.sizeText ? " · " + r.product.sizeText : ""} (via ${r.source})` : "Not found. " + (r.tried || []).map(t => t.provider + ": " + t.result + (t.error ? " (" + t.error + ")" : "")).join(" · ") } catch (x) { $("#provres").textContent = x.message }
      return;
    }
    const providers = [...document.querySelectorAll(".prov")].map(el => {
      const p = { id: el.dataset.pid, enabled: el.querySelector("[data-pen]").checked };
      const k = el.querySelector("[data-pkey]"); if (k) p.key = k.value;
      if (p.id === "custom") { p.url = el.querySelector("[data-purl]").value; p.headerName = el.querySelector("[data-phn]").value; p.headerValue = el.querySelector("[data-phv]").value; p.map = {}; el.querySelectorAll("[data-pmap]").forEach(i => { p.map[i.dataset.pmap] = i.value }) }
      return p;
    });
    try { IV.provs = (await api("PUT", "/api/v1/inventory/providers", { providers })).data; ivMsg("Barcode services saved.") } catch (x) { ivMsg(x.message, true) }
    ivDraw(); return;
  }
});

/* ---------- recipes: make N servings and update stock ---------- */
const MK = { res: null, confirm: false };
async function renderMK() {
  const box = $("#mk"); if (!box || !cur) return;
  if (!me || !ivCan.w()) { box.innerHTML = ""; return }
  if (!IV.st.length) { try { IV.st = (await api("GET", "/api/v1/inventory/stations")).data } catch (e) { return } }
  if (!$("#mk")) return;
  let sid = ""; try { sid = localStorage.getItem("rc:mkst") || "" } catch (e) { }
  if (!IV.st.some(s => s.id === sid)) sid = IV.st[0] ? IV.st[0].id : "";
  MK.res = null; MK.confirm = false;
  box.innerHTML = `<h3 class="sec">Made it? Update the inventory</h3>
<div class="row"><label>Station<select id="mks">${ivOpts(IV.st.map(s => [s.id, s.name]), sid)}</select></label>
<label>Servings made<input id="mkq" class="sm" inputmode="decimal" value="${esc(target || cur.servings)}"></label>
<button id="mkp">Preview</button><button id="mkg" class="pri">Make and update inventory</button></div><div id="mkr"></div>`;
}
function mkShow() {
  const r = MK.res, el = $("#mkr"); if (!el || !r) return;
  const short = r.lines.some(l => l.status === "short");
  const rows = r.lines.map(l => l.status === "untracked" ? `<tr><td>${esc(l.name)}</td><td colspan="3" class="badge">Not tracked in the inventory, skipped</td></tr>`
    : l.status === "unit" ? `<tr><td>${esc(l.name)}</td><td colspan="3" class="warn" style="margin:0">${esc(l.note)}</td></tr>`
      : `<tr class="${l.status === "short" ? "islow" : ""}"><td>${esc(l.name)}</td><td>${ivNum(l.need)} ${esc(l.unit)}</td><td>${ivNum(l.available)} ${esc(l.unit)}</td><td>${l.status === "short" ? `<span class="lowb">Short by ${ivNum(l.short)} ${esc(l.unit)}</span>` : ivNum(l.after) + " " + esc(l.unit) + " left"}</td></tr>`).join("");
  el.innerHTML = `<div class="note" style="margin-top:0">${r.done ? "Made" : "Preview:"} <b>${ivNum(r.servings)}</b> serving${r.servings === 1 ? "" : "s"} of ${esc(r.recipeName)} at ${esc(r.stationName)}.</div>
<div class="scroll"><table style="min-width:520px"><thead><tr><th>Ingredient</th><th>Needed</th><th>In stock</th><th>After</th></tr></thead><tbody>${rows}</tbody></table></div>
${r.done ? `<div class="okb" style="margin:6px 0">Inventory updated. <button id="mkundo" data-log="${esc(r.logId)}">Undo</button></div>${(r.nowLow || []).length ? `<div class="warn">⚠ Now below the minimum: ${r.nowLow.map(l => `${esc(l.name)} (${ivNum(l.quantity)} of ${ivNum(l.minimum)} ${esc(l.unit)})`).join(", ")}</div>` : ""}`
      : short ? `<div class="warn">Some ingredients are short. Making it anyway takes their stock down to 0.</div>` : ""}`;
}
document.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b || !b.closest("#mk")) return;
  const run = async dry => {
    const s = $("#mks").value, q = num($("#mkq").value);
    if (!(q > 0)) { $("#mkr").innerHTML = `<div class="warn">Enter how many servings you made.</div>`; return null }
    try { localStorage.setItem("rc:mkst", s) } catch (x) { }
    if (!cur.id) { $("#mkr").innerHTML = `<div class="warn">Give the recipe a moment to save first.</div>`; return null }
    return api("POST", "/api/v1/inventory/make", { recipe: cur.id, servings: q, station: s, dryRun: dry });
  };
  try {
    if (b.id === "mkp") { MK.res = await run(true); MK.confirm = false; if (MK.res) mkShow() }
    else if (b.id === "mkg") {
      const p = await run(true); if (!p) return;
      if (p.lines.some(l => l.status === "short") && !MK.confirm) { MK.res = p; MK.confirm = true; mkShow(); b.textContent = "Make anyway"; return }
      const r = await run(false); if (!r) return; r.done = true; MK.res = r; MK.confirm = false; b.textContent = "Make and update inventory"; mkShow(); ivBadge(r.summary); IV.loaded = false;
    } else if (b.id === "mkundo") {
      const r = await api("POST", "/api/v1/inventory/log/" + encodeURIComponent(b.dataset.log) + "/undo"); ivBadge(r.summary); IV.loaded = false; MK.res = null; $("#mkr").innerHTML = `<div class="okb">Undone. The stock is back as it was.</div>`;
    }
  } catch (x) { $("#mkr").innerHTML = `<div class="warn">${esc(x.message)}</div>` }
});
