/* History tab (admins and managers): every change to prices, vendors, menu, recipes and inventory setup, with Undo. Server side: history.js. */
"use strict";
const HS = { data: null, f: { user: "", type: "", q: "" }, open: new Set(), arm: "", msg: "", bad: false, days: 180, cooks: false, more: [] };
const hsBox = () => document.getElementById("hs");
const hsDate = t => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const hsSrc = s => ({ ui: "", api: "API", import: "Import", invoice: "Invoice", undo: "Undo", system: "System" }[s] ?? s);
async function hsCall(method, url, body) {
  const r = await fetch(url, { method, headers: { "X-Requested-With": "recipe-app", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
  let d = null; try { d = await r.json() } catch (e) { }
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out") }
  if (!r.ok) throw Object.assign(new Error((d && d.error) || "HTTP " + r.status), { data: d });
  return d;
}
const hsQuery = (extra = {}) => { const p = new URLSearchParams(); const f = { ...HS.f, ...extra }; Object.entries(f).forEach(([k, v]) => { if (v) p.set(k, v) }); const s = p.toString(); return s ? "?" + s : "" };
function hsMsg(t, bad) { HS.msg = t; HS.bad = !!bad; const m = document.getElementById("hsmsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
async function renderHS() {
  if (!hsBox()) return;
  if (!HS.data) hsBox().innerHTML = `<div class="note">Loading…</div>`;
  try {
    HS.data = await hsCall("GET", "/api/history" + hsQuery()); HS.more = [];
    if (me && me.role === "admin") { const s = await hsCall("GET", "/api/history/settings"); HS.days = s.days; HS.cooks = s.cooks }
  } catch (e) { hsBox().innerHTML = `<div class="warn">${esc(e.message)}</div>`; return }
  hsDraw();
}
function hsRow(b) {
  const one = b.count === 1 && b.entries.length === 1, open = HS.open.has(b.batch);
  const title = one ? b.entries[0].summary : `${b.count} changes`;
  const sub = one ? "" : b.entries.slice(0, open ? 30 : 2).map(e => `<div class="hsline${e.undone ? " hsu" : ""}">${esc(e.summary)}</div>`).join("") + (b.count > (open ? 30 : 2) ? `<div class="note" style="margin:2px 0 0">${open ? `…and ${b.count - 30} more` : ""}</div>` : "");
  const tog = !one && b.count > 2 ? ` <button class="linkbtn" data-hsopen="${esc(b.batch)}">${open ? "Show less" : "Show all " + Math.min(b.count, 30)}</button>` : "";
  return `<div class="hsrow${b.undone ? " hsd" : ""}"><div class="hsmain"><div class="hstitle">${esc(title)}</div>${sub}${tog}<div class="note" style="margin:3px 0 0">${esc(hsDate(b.at))} · ${esc(b.user || "open access")}${hsSrc(b.src) ? " · " + esc(hsSrc(b.src)) : ""}</div></div><div class="hsact">${b.undone ? `<span class="badge">Undone</span>` : b.canUndo ? `<button data-hsundo="${esc(b.batch)}"${HS.arm === b.batch ? ' class="del"' : ""}>${HS.arm === b.batch ? "Sure? Undo" : "Undo"}</button>` : ""}</div></div>`;
}
function hsDraw() {
  const d = HS.data, f = HS.f; if (!d || !hsBox()) return;
  const types = [["", "All changes"], ["price", "Ingredients and prices"], ["recipe", "Recipes"], ["menu", "Menu"], ["vendor", "Vendors"], ["group", "Groups"], ["inventory", "Inventory setup"], ["delete", "Deletions"], ["import", "Imports"], ["invoice", "Invoices"]];
  let h = `<h2 style="font-size:16px;margin:0 0 6px">History</h2><div class="note" style="margin:0 0 8px">Every change to ingredients, prices, vendors, the menu, recipes and inventory setup is kept for ${d.days ? d.days + " days" : "ever"}. Undo puts the old value back; it is refused when the same item was changed again later (undo that one first). Stock counts are not listed here.</div>
<div class="row" style="margin-top:0"><label>Person<select id="hsuser"><option value="">Everyone</option>${d.users.map(u => `<option value="${esc(u)}"${f.user === u ? " selected" : ""}>${esc(u)}</option>`).join("")}</select></label>
<label>Type<select id="hstype">${types.map(([v, l]) => `<option value="${v}"${f.type === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
<label>Ingredient or recipe<input id="hsq" type="search" value="${esc(f.q)}" placeholder="Search"></label>
<a class="btn" id="hscsv" href="/api/history/export.csv${hsQuery()}" download>Export CSV</a></div>`;
  const all = [...d.batches, ...HS.more];
  h += all.length ? all.map(hsRow).join("") : `<div class="note">Nothing found.</div>`;
  const nxt = HS.nextCur === undefined ? d.next : HS.nextCur;
  if (nxt) h += `<div class="row"><button id="hsmore" data-cur="${nxt}">Show older changes</button></div>`;
  if (me && me.role === "admin") h += `<details style="margin-top:16px"><summary>History settings</summary><div class="row"><label>Keep history for (days, 0 = forever)<input id="hsdays" type="number" min="0" max="3650" value="${esc(HS.days)}" style="width:110px"></label><label class="aprad"><input type="checkbox" id="hscooks"${HS.cooks ? " checked" : ""}> Let cooks open a list of their own recipe edits (Account tab)</label><button id="hssave" class="pri">Save</button></div></details>`;
  h += `<div id="hsmsg" class="${HS.bad ? "warn" : "note"}">${esc(HS.msg)}</div>`;
  hsBox().innerHTML = h;
}
let hsT = null;
document.addEventListener("input", e => { if (e.target.id === "hsq") { HS.f.q = e.target.value; clearTimeout(hsT); hsT = setTimeout(() => { HS.nextCur = undefined; renderHS().then(() => { const i = document.getElementById("hsq"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length) } }) }, 300) } });
document.addEventListener("change", e => {
  if (e.target.id === "hsuser") { HS.f.user = e.target.value; HS.nextCur = undefined; renderHS() }
  if (e.target.id === "hstype") { HS.f.type = e.target.value; HS.nextCur = undefined; renderHS() }
});
document.addEventListener("click", async e => {
  const b = e.target.closest("#hs button, #hl"); if (!b) return;
  if (b.id === "hl") { if (pv !== "hs") showView("hs"); return }
  if (b.dataset.hsopen) { HS.open.has(b.dataset.hsopen) ? HS.open.delete(b.dataset.hsopen) : HS.open.add(b.dataset.hsopen); hsDraw(); return }
  if (b.dataset.hsundo) {
    if (HS.arm !== b.dataset.hsundo) { HS.arm = b.dataset.hsundo; hsDraw(); return }
    HS.arm = ""; b.disabled = true;
    try { const r = await hsCall("POST", "/api/history/undo", { batch: b.dataset.hsundo }); try { sessionStorage.setItem("rc:goto", "hs") } catch (x) { } hsMsg("Undone (" + r.count + " change" + (r.count === 1 ? "" : "s") + "). Reloading…"); setTimeout(() => location.reload(), 700) }
    catch (x) { hsDraw(); hsMsg(x.message, true) }
    return;
  }
  if (b.id === "hsmore") {
    try { const r = await hsCall("GET", "/api/history" + hsQuery({ before: b.dataset.cur })); HS.more.push(...r.batches); HS.nextCur = r.next; hsDraw() } catch (x) { hsMsg(x.message, true) }
    return;
  }
  if (b.id === "hssave") { try { const s = await hsCall("PUT", "/api/history/settings", { days: document.getElementById("hsdays").value, cooks: document.getElementById("hscooks").checked }); HS.days = s.days; HS.cooks = s.cooks; hsMsg("Saved."); renderHS() } catch (x) { hsMsg(x.message, true) } }
});
/* Cooks: a collapsed list of their own recipe edits, when an admin allows it (appended to the Account tab). */
window.hsMine = async function () {
  const us = document.getElementById("us"); if (!us || !me || me.role !== "cook" || document.getElementById("hsmine")) return;
  let d; try { d = await hsCall("GET", "/api/history/mine") } catch (e) { return }
  const el = document.createElement("details"); el.id = "hsmine"; el.style.marginTop = "16px";
  el.innerHTML = `<summary>My recent recipe edits (${d.entries.length})</summary>${d.entries.length ? d.entries.map(x => `<div class="hsline">${esc(x.summary)} <span class="note" style="margin:0">· ${esc(hsDate(x.at))}</span></div>`).join("") : `<div class="note">Nothing yet.</div>`}`;
  us.appendChild(el);
};
(function () {
  const css = document.createElement("style");
  css.textContent = `#hs a.btn{display:inline-block;padding:7px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);text-decoration:none;font:14px system-ui,sans-serif;align-self:flex-end}
.hsrow{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;padding:10px 0;border-top:1px solid var(--line)}.hsrow.hsd .hstitle{color:var(--mute);text-decoration:line-through}
.hsmain{min-width:0;flex:1}.hstitle{font-weight:600;overflow-wrap:anywhere}.hsline{font-size:13px;color:var(--mute);overflow-wrap:anywhere}.hsline.hsu{text-decoration:line-through}
.hsact{flex:none}.linkbtn{border:0;background:none;color:var(--acc);padding:0;font-size:13px;cursor:pointer}
@media(max-width:640px){.hsrow{flex-direction:column}.hsact{align-self:flex-start}}`;
  document.head.appendChild(css);
  try { if (sessionStorage.getItem("rc:goto") === "hs") { sessionStorage.removeItem("rc:goto"); const t = setInterval(() => { const b = document.getElementById("hl"); if (b && !b.hidden) { clearInterval(t); b.click() } }, 150); setTimeout(() => clearInterval(t), 5000) } } catch (e) { }
})();
