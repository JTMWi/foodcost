/* Price history, "Price changes" view, price-rise alerts and cost trends (server side: pricehist.js, derived from the change log).
   Decorates the existing screens after they render; nothing here is needed for the app to work. Never loaded data for cooks (the server refuses). */
"use strict";
const PH = { al: null, open: false, days: 30, min: "", rows: null, busy: false, msg: "", th: 10 };
const phMoney = v => v == null ? "–" : (Math.round(v * 10000) / 10000).toString();
const phDay = t => t ? new Date(t).toLocaleDateString([], { dateStyle: "medium" }) : "earlier";
const phMe = () => { try { return me } catch (e) { return null } };
const phOk = () => { const m = phMe(); return !!m && m.role !== "cook" };
async function phGet(url) { const r = await fetch(url, { credentials: "same-origin" }); let d = null; try { d = await r.json() } catch (e) { } if (!r.ok) throw new Error((d && d.error) || "HTTP " + r.status); return d }
async function phPut(url, body) { const r = await fetch(url, { method: "PUT", credentials: "same-origin", headers: { "X-Requested-With": "recipe-app", "Content-Type": "application/json" }, body: JSON.stringify(body) }); let d = null; try { d = await r.json() } catch (e) { } if (!r.ok) throw new Error((d && d.error) || "HTTP " + r.status); return d }
const phPct = p => p == null ? "new" : (p > 0 ? "+" : "") + p + "%";
const phUnit = x => x && x.unitPrice ? phMoney(x.unitPrice.value) + " per " + x.unitPrice.per : phMoney(x && x.price) + " per pack";

/* ---- small line chart (inline SVG, follows the theme) ---- */
function phChart(points, key, fmt) {
  const pts = points.filter(p => p[key] != null); if (pts.length < 2) return `<div class="note" style="margin:6px 0">${pts.length ? "Only one value so far: " + fmt(pts[0][key]) : "No data yet."}</div>`;
  const t0 = pts[0].at == null ? pts[1].at - 86400000 : pts[0].at, t1 = pts[pts.length - 1].at, span = Math.max(1, t1 - t0);
  const vs = pts.map(p => p[key]), lo = Math.min(...vs), hi = Math.max(...vs), rng = hi - lo || Math.max(1, Math.abs(hi) * .1);
  const W = 320, Hh = 110, L = 8, R = 8, T = 14, B = 18;
  const x = p => L + ((p.at == null ? t0 : p.at) - t0) / span * (W - L - R), y = v => T + (1 - (v - lo) / rng) * (Hh - T - B);
  let d = ""; pts.forEach((p, i) => { d += (i ? `H${x(p).toFixed(1)}V` : `M`) + (i ? "" : x(p).toFixed(1) + " ") + y(p[key]).toFixed(1) + (i ? "" : "") });
  const dots = pts.map(p => `<circle cx="${x(p).toFixed(1)}" cy="${y(p[key]).toFixed(1)}" r="3" fill="var(--acc)"><title>${esc(phDay(p.at))}: ${esc(fmt(p[key]))}</title></circle>`).join("");
  return `<svg viewBox="0 0 ${W} ${Hh}" width="100%" role="img" aria-label="Chart" style="max-width:420px;display:block"><path d="${d}" fill="none" stroke="var(--acc)" stroke-width="2"/>${dots}<text x="${L}" y="${T - 3}" font-size="10" fill="var(--mute)">${esc(fmt(hi))}</text><text x="${L}" y="${Hh - 4}" font-size="10" fill="var(--mute)">${esc(fmt(lo))}</text><text x="${W - R}" y="${Hh - 4}" font-size="10" text-anchor="end" fill="var(--mute)">${esc(phDay(t1))}</text></svg>`;
}

/* ---- ingredient history popup ---- */
async function phShow(k) {
  closePop(); const o = document.createElement("div"); o.id = "phpop"; o.innerHTML = `<div class="phbox" role="dialog" aria-label="Price history"><div class="note">Loading…</div></div>`; document.body.appendChild(o);
  try {
    const d = await phGet("/api/v1/ingredients/" + encodeURIComponent(k) + "/price-history"), pts = d.points;
    const rows = pts.slice().reverse().map(p => `<tr><td data-l="Date">${esc(p.at ? phDay(p.at) : "Before the log")}</td><td data-l="Price">${esc(phMoney(p.price))} per ${esc(phMoney(p.packSize))} ${esc(p.unit)}</td><td data-l="Per unit">${esc(p.unitPrice ? phMoney(p.unitPrice.value) + " / " + p.unitPrice.per : "–")}</td><td data-l="Vendor">${esc(p.vendor || "")}</td><td data-l="By">${esc(p.changedBy || "")}${p.source && p.source !== "ui" ? " · " + esc(p.source) : ""}</td></tr>`).join("");
    o.querySelector(".phbox").innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px"><h3 style="margin:0;font-size:15px">Price history: ${esc(d.ingredient)}</h3><button id="phclose" aria-label="Close">×</button></div><div class="note" style="margin:4px 0">Price per kg, l or piece, so a change of pack size compares fairly.</div>${phChart(pts.map(p => ({ at: p.at, v: p.unitPrice ? p.unitPrice.value : null })), "v", phMoney)}<div class="scroll"><table style="min-width:420px"><thead><tr><th>Date</th><th>Price</th><th>Per unit</th><th>Vendor</th><th>By</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  } catch (e) { o.querySelector(".phbox").innerHTML = `<div class="warn">${esc(e.message)}</div><button id="phclose">Close</button>` }
}
function closePop() { const o = document.getElementById("phpop"); if (o) o.remove() }
document.addEventListener("keydown", e => { if (e.key === "Escape") closePop() });

/* ---- price changes view ---- */
async function phLoadRows() {
  PH.busy = true; PH.msg = ""; phDrawPanel();
  try { PH.rows = (await phGet(`/api/v1/price-changes?days=${PH.days}${PH.min !== "" && !isNaN(Number(PH.min)) ? "&minPercent=" + encodeURIComponent(PH.min) : ""}`)).data } catch (e) { PH.rows = []; PH.msg = e.message }
  PH.busy = false; phDrawPanel();
}
function phDrawPanel() {
  const el = document.getElementById("phc"); if (!el) return;
  el.hidden = !PH.open; if (!PH.open) return;
  const rows = PH.rows ? PH.rows.map(r => `<tr class="${r.percent != null && r.percent >= PH.th ? "nop" : ""}"><td data-l="Ingredient"><button class="linkbtn" data-phk="${esc(r.id)}">${esc(r.ingredient)}</button></td><td data-l="Was">${r.from ? esc(phUnit(r.from)) : "–"}</td><td data-l="Now">${esc(phUnit(r.to))}</td><td data-l="Change" style="font-weight:600;color:${r.percent > 0 ? "var(--bad)" : r.percent < 0 ? "var(--ok)" : "inherit"}">${esc(phPct(r.percent))}</td><td data-l="Last change">${esc(phDay(r.lastChange))}</td></tr>`).join("") : "";
  el.innerHTML = `<h3>Price changes</h3><div class="row" style="margin-top:0"><label>Period<select id="phdays">${[7, 30, 90].map(d => `<option value="${d}"${PH.days === d ? " selected" : ""}>Last ${d} days</option>`).join("")}</select></label><label>Rose by at least (%)<input id="phmin" class="sm" inputmode="decimal" value="${esc(PH.min)}" placeholder="any"></label>${phMe().role === "admin" ? `<label>Alert above (%)<input id="phth" class="sm" inputmode="decimal" value="${esc(PH.th)}"></label><button id="phthsave">Save alert level</button>` : ""}<button id="phhide">Close</button></div>
<div class="note" style="margin:0 0 6px">The badge on the Price list tab and the red ▲ on recipes and menu items count ingredients that rose by ${esc(PH.th)}% or more in the last 30 days.</div>${PH.busy ? `<div class="note">Loading…</div>` : PH.rows && PH.rows.length ? `<div class="scroll"><table style="min-width:560px"><thead><tr><th>Ingredient</th><th>Was</th><th>Now</th><th>Change</th><th>Last change</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="note">No price changes in this period.</div>`}<div id="phmsg" class="${PH.msg && /^Saved/.test(PH.msg) ? "note" : "warn"}">${esc(PH.msg)}</div>`;
}

/* ---- alerts: badge on the tab, red marks on recipes and menu items ---- */
async function phAlerts() {
  if (!phOk()) return;
  try { PH.al = await phGet("/api/v1/price-alerts"); PH.th = PH.al.thresholdPercent } catch (e) { PH.al = null; return }
  let b = document.getElementById("plb"); if (!b) { b = document.createElement("b"); b.id = "plb"; b.className = "nbadge"; document.getElementById("pl").appendChild(b) }
  const n = PH.al.ingredients.length; b.hidden = !n; b.textContent = n; b.title = n + " ingredient" + (n === 1 ? "" : "s") + " rose by " + PH.th + "% or more in the last 30 days";
  phMark(); phDrawPanel();
}
function phMark() {
  if (!PH.al) return;
  document.querySelectorAll("#list .phflag, #mn .phflag").forEach(x => x.remove());
  const tip = l => "Price rise: " + l.ingredients.join(", ");
  const R = new Map(PH.al.recipes.map(r => [r.id, r])), Mn = new Map(PH.al.menuItems.map(m => [m.id, m]));
  document.querySelectorAll("#list .rr[data-id]").forEach(el => { if (el.querySelector(".phflag")) return; const r = R.get(el.dataset.id); if (r) el.querySelector("b").insertAdjacentHTML("beforeend", ` <span class="phflag" title="${esc(tip(r))}">▲</span>`) });
  document.querySelectorAll("#mn [data-mid]").forEach(el => { if (el.querySelector(".phflag")) return; const m = Mn.get(el.dataset.mid); if (m) el.insertAdjacentHTML("beforeend", ` <span class="phflag" title="${esc(tip(m))}">▲</span>`) });
}

/* ---- cost trend panels (recipe and menu item) ---- */
function phTrendBox(host, url, what) {
  if (!phOk() || !host || host.parentNode.querySelector(".phtr")) return;
  const d = document.createElement("details"); d.className = "phtr"; d.innerHTML = `<summary>Cost trend</summary><div class="phtrb"><div class="note">Loading…</div></div>`;
  host.insertAdjacentElement("afterend", d);
  d.addEventListener("toggle", async () => {
    if (!d.open || d.dataset.done) return; d.dataset.done = "1";
    const box = d.querySelector(".phtrb");
    try {
      const t = await phGet(url), pts = t.points;
      const mv = t.movedMost ? `<div class="note" style="margin:4px 0">Moved the cost most: <b>${esc(t.movedMost.ingredient)}</b> (${t.movedMost.change > 0 ? "+" : ""}${esc(phMoney(t.movedMost.change))} per ${what}).</div>` : "";
      box.innerHTML = `<div class="note" style="margin:0 0 4px">${what === "serving" ? "Cost per serving" : "Cost per portion"} over the last ${t.days} days, re-costed with the prices that were valid then (groups use today's default ingredient). Only saved changes appear.</div>${phChart(pts, "cost", phMoney)}${mv}`;
    } catch (e) { box.innerHTML = `<div class="warn">${esc(e.message)}</div>`; delete d.dataset.done }
  });
}

/* ---- hooks into the existing renderers ---- */
function phWrap(name, after) { const f = window[name]; if (typeof f !== "function" || f.__ph) return; const w = function () { const r = f.apply(this, arguments); try { after() } catch (e) { console.error(e) } return r }; w.__ph = 1; window[name] = w }
let phT = null; const phSoon = () => { clearTimeout(phT); phT = setTimeout(phAlerts, 4000) };
function phInit() {
  phWrap("renderPB", () => {
    if (!phOk()) return;
    document.querySelectorAll('#pb [data-pk][data-pf="price"]').forEach(inp => { if (inp.parentNode.querySelector(".phb")) return; inp.insertAdjacentHTML("afterend", `<button class="phb" data-phk="${esc(inp.dataset.pk)}" title="Price history" aria-label="Price history of ${esc(book[inp.dataset.pk] ? book[inp.dataset.pk].n : "")}">📈</button>`) });
    const h = document.querySelector("#pb .pblist h3");
    if (h && !document.getElementById("phopen")) h.insertAdjacentHTML("afterend", `<div class="row" style="margin:0 0 8px"><button id="phopen">Price changes${PH.al && PH.al.ingredients.length ? ` · ${PH.al.ingredients.length} above ${esc(PH.th)}%` : ""}</button></div><section id="phc" class="pbadd" hidden></section>`);
    phDrawPanel(); if (PH.open && !PH.rows && !PH.busy) phLoadRows(); phSoon();
  });
  phWrap("renderList", phMark); phWrap("renderMN", phMark);
  phWrap("renderEd", () => { const t = document.querySelector("#ed .tot"); if (t && cur && cur.id && cur.updated) phTrendBox(t, `/api/v1/recipes/${encodeURIComponent(cur.id)}/cost-trend?days=180`, "serving") });
  phWrap("renderMB", () => { const t = document.querySelector("#mnb .tot"); if (t && typeof mcur !== "undefined" && mcur) phTrendBox(t, `/api/v1/menu-items/${encodeURIComponent(mcur)}/cost-trend?days=180`, "portion") });
  const t = setInterval(() => { if (phMe()) { clearInterval(t); phAlerts() } }, 300); setTimeout(() => clearInterval(t), 20000);
}
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.phk) { phShow(b.dataset.phk); return }
  if (b.id === "phclose") { closePop(); return }
  if (b.id === "phopen") { PH.open = !PH.open; if (PH.open) { PH.rows = null; phDrawPanel(); phLoadRows() } else phDrawPanel(); return }
  if (b.id === "phhide") { PH.open = false; phDrawPanel(); return }
  if (b.id === "phthsave") { phPut("/api/v1/price-alerts/threshold", { percent: Number(document.getElementById("phth").value) }).then(() => { PH.msg = "Saved."; return phAlerts() }).then(() => { phDrawPanel(); const m = document.getElementById("phmsg"); if (m) { m.textContent = "Saved."; m.className = "note" } }).catch(x => { PH.msg = x.message; phDrawPanel() }); return }
});
document.addEventListener("change", e => {
  if (e.target.id === "phdays") { PH.days = Number(e.target.value); phLoadRows() }
  if (e.target.id === "phmin") { PH.min = e.target.value.trim(); phLoadRows() }
});
(function () {
  const css = document.createElement("style");
  css.textContent = `#phpop{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px}
.phbox{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:14px;max-width:560px;width:100%;max-height:90vh;overflow:auto}
.phb{border:0;background:none;padding:2px 4px;margin-left:4px;font-size:15px;cursor:pointer;vertical-align:middle}
.phflag{color:var(--bad);font-size:11px;font-weight:700}.phtr{margin:10px 0}.phtr summary{cursor:pointer;font-weight:600}
#phc .linkbtn{border:0;background:none;color:var(--acc);padding:0;font-size:inherit;cursor:pointer;text-align:left}`;
  document.head.appendChild(css); phInit();
})();
