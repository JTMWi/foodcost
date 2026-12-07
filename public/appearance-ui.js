/* Appearance: light/dark mode (per device), and for admins the app name, logo, icon and colours (for everyone).
   Loaded after the main script; uses its helpers ($, esc, me, api, showView). The server side is brand.js. */
"use strict";
const AP = { tab: "acc", brand: null, draft: null, msg: "", bad: false, arm: false };
const AP_LABELS = { acc: "Accent (buttons, highlights)", bg: "Page background", card: "Cards and input fields", ink: "Text", mute: "Muted text", line: "Lines and borders", acc2: "Accent tint (selected items)", ok: "Good (in stock, ✓)", bad: "Warning (low, errors)" };
const AP_MAIN = ["acc", "bg", "card", "ink"], AP_MORE = ["mute", "line", "acc2", "ok", "bad"];
const apAdmin = () => !!me && me.role === "admin";

/* ---------- mode: automatic, light or dark, remembered on this device ---------- */
const apMode = () => { try { const m = localStorage.getItem("rc:theme"); return m === "light" || m === "dark" ? m : "auto" } catch (e) { return "auto" } };
function apSetMode(m) {
  try { m === "auto" ? localStorage.removeItem("rc:theme") : localStorage.setItem("rc:theme", m) } catch (e) { }
  const r = document.documentElement; if (m === "auto") delete r.dataset.theme; else r.dataset.theme = m;
  apBtn(); apMeta();
}
function apBtn() { const b = document.getElementById("thb"); if (!b) return; const m = apMode(); b.textContent = m === "dark" ? "🌙" : m === "light" ? "☀️" : "🌓"; b.title = "Theme: " + (m === "auto" ? "automatic (follows your device)" : m) + ". Click to change."; b.setAttribute("aria-label", b.title) }
function apDark() { const m = apMode(); return m === "dark" || (m === "auto" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches) }
function apMeta() {
  if (!AP.brand) return;
  const c = (apDark() ? AP.brand.dark : AP.brand.light).bg;
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => { m.removeAttribute("media"); m.setAttribute("content", c) });
}

/* ---------- applying the saved branding to the page ---------- */
function apApply(b) {
  AP.brand = b;
  const bn = document.getElementById("bn"), bl = document.getElementById("bl");
  if (bn) { bn.textContent = b.name; bn.hidden = !!b.logo && !b.showName }
  if (bl) { bl.innerHTML = b.logo ? `<img src="${esc(b.logo.url)}" alt="${esc(b.name)}" style="height:34px;max-width:180px;vertical-align:middle;object-fit:contain;border-radius:4px">` : "🍲" }
  document.title = b.name;
  const ic = document.querySelector('link[rel="icon"]'); if (ic) ic.href = (b.icon ? b.icon.url : "/icon-192.png");
  const at = document.querySelector('link[rel="apple-touch-icon"]'); if (at) at.href = (b.icon ? b.icon.url : "/apple-touch-icon.png");
  apMeta();
}
async function apLoad() { try { const r = await fetch("/api/brand"); if (r.ok) apApply(await r.json()) } catch (e) { } }
function apReloadCss() {
  const l = document.getElementById("thcss"); if (!l) return;
  l.addEventListener("load", () => apPreview(null), { once: true });
  l.href = "/theme.css?" + Date.now();
}

/* ---------- live preview of unsaved colours ---------- */
function apVars(c) { return Object.keys(AP_LABELS).map(k => `--${k}:${c[k]}`).join(";") }
function apLum(h) { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
const apOn = acc => apLum(acc) > 0.4 ? "#1a1411" : "#ffffff";
function apRatio(a, b) { const x = apLum(a), y = apLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
function apPreview(d) {
  let st = document.getElementById("apprev");
  if (!d) { if (st) st.remove(); return }
  if (!st) { st = document.createElement("style"); st.id = "apprev"; document.head.appendChild(st) }
  const L = apVars(d.light) + ";--onacc:" + apOn(d.light.acc), D = apVars(d.dark) + ";--onacc:" + apOn(d.dark.acc) + ";color-scheme:dark";
  st.textContent = `:root{${L}}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${D}}}:root[data-theme="dark"]{${D}}:root[data-theme="light"]{${L}}`;
}
function apWarnings(d) {
  const out = [];
  for (const [n, c] of [["light", d.light], ["dark", d.dark]]) {
    if (apRatio(c.ink, c.bg) < 4.5) out.push(`${n}: text on the background is hard to read`);
    if (apRatio(c.ink, c.card) < 4.5) out.push(`${n}: text on cards is hard to read`);
    if (apRatio(c.acc, c.bg) < 3) out.push(`${n}: the accent barely stands out from the background`);
    if (apRatio(apOn(c.acc), c.acc) < 4.5) out.push(`${n}: button text on the accent is hard to read`);
  }
  return out;
}

/* ---------- the panel ---------- */
function apMsg(t, bad) { AP.msg = t; AP.bad = !!bad; const m = document.getElementById("apmsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
function apPick(mode, c, label) { return `<label class="apc"><input type="color" data-apc="${mode}.${c}" value="${esc(AP.draft[mode][c])}" aria-label="${esc(label)} (${mode})"><span>${esc(label)}</span><code data-aph="${mode}.${c}">${esc(AP.draft[mode][c])}</code></label>` }
function apPic(kind, title, help) {
  const b = AP.brand, cur = b[kind];
  return `<div class="appic"><h4>${title}</h4>
<div class="appre">${cur ? `<img src="${esc(cur.url)}" alt="" style="max-width:${kind === "icon" ? 64 : 180}px;max-height:64px;object-fit:contain">` : `<span class="note" style="margin:0">None set (default shown)</span>`}</div>
<div class="note" style="margin:4px 0">${help}</div>
<div class="row" style="margin:0 0 6px"><button data-apup="${kind}">Upload…</button><input type="file" id="apf-${kind}" data-apfile="${kind}" accept="image/png,image/jpeg,image/webp" hidden>${cur ? `<button class="del" data-aprm="${kind}">Remove</button>` : ""}</div>
<div class="row" style="margin:0"><label style="flex:1 1 220px">Or fetch from a web address<input data-apurl="${kind}" placeholder="https://example.com/ (a picture, or a page that names one)"></label><button data-apfetch="${kind}">Fetch</button></div></div>`;
}
function apPanel() {
  const m = apMode();
  const radio = (v, t) => `<label class="aprad"><input type="radio" name="apmode" value="${v}"${m === v ? " checked" : ""}> ${t}</label>`;
  let h = `<h2 style="font-size:16px;margin:0 0 4px">Theme</h2>
<div class="note" style="margin:0 0 6px">Your choice for this browser. Automatic follows your device’s light or dark setting.</div>
<div class="row" style="margin-top:0">${radio("auto", "🌓 Automatic")}${radio("light", "☀️ Light")}${radio("dark", "🌙 Dark")}</div>`;
  if (!apAdmin()) return h + `<div class="note">The name, logo, icon and colours are set by an admin.</div>`;
  if (!AP.brand || !AP.draft) return h + `<div class="note">Loading…</div>`;
  const d = AP.draft, warn = apWarnings(d);
  h += `<h2 style="font-size:16px;margin:22px 0 4px">Name, logo and icon <span class="badge">for everyone</span></h2>
<div class="row" style="margin-top:0"><label>App name<input id="apname" maxlength="40" value="${esc(d.name)}"></label>
<label style="flex-direction:row;align-items:center;gap:6px;padding-bottom:6px"><input type="checkbox" id="apshow"${d.showName ? " checked" : ""}> Show the name next to the logo</label></div>
<div class="apgrid2">${apPic("logo", "Logo", "Shown in the header and on the sign-in page. PNG, JPEG or WebP, up to 1 MB.")}${apPic("icon", "Icon", "Used for the browser tab and when the app is added to a home screen. Square PNG, at least 192 × 192 pixels, up to 1 MB.")}</div>
<h2 style="font-size:16px;margin:22px 0 4px">Colours <span class="badge">for everyone</span></h2>
<div class="note" style="margin:0 0 6px">Changes show on this page straight away; press <b>Save colours</b> to keep them. Use the theme choice above to look at light and dark in turn.</div>
<div class="apgrid2">${["light", "dark"].map(mode => `<div class="apcol"><h4>${mode === "light" ? "☀️ Light" : "🌙 Dark"}</h4>${AP_MAIN.map(c => apPick(mode, c, AP_LABELS[c])).join("")}
<details><summary>More colours</summary>${AP_MORE.map(c => apPick(mode, c, AP_LABELS[c])).join("")}</details></div>`).join("")}</div>
<div id="apwarn" class="warn"${warn.length ? "" : " hidden"}>${esc(warn.join("; "))}</div>
<div class="row"><button id="apsave" class="pri">Save colours and name</button><button id="apreset" class="del">${AP.arm ? "Sure? Back to the original colours" : "Reset colours and name"}</button></div>`;
  return h + `<div id="apmsg" class="${AP.bad ? "warn" : "note"}">${esc(AP.msg)}</div>`;
}
function apDraw() {
  const box = document.getElementById("usapp"); if (!box) return;
  if (AP.brand && !AP.draft) AP.draft = JSON.parse(JSON.stringify({ name: AP.brand.name, showName: AP.brand.showName, light: AP.brand.light, dark: AP.brand.dark }));
  box.innerHTML = apPanel();
}
function apShowTab() {
  const acc = document.getElementById("usacc"), app = document.getElementById("usapp"), bk = document.getElementById("usbk"); if (!acc || !app) return;
  acc.hidden = AP.tab !== "acc"; app.hidden = AP.tab !== "app"; if (bk) bk.hidden = AP.tab !== "bk";
  document.querySelectorAll("#us [data-ustab]").forEach(b => { b.classList.toggle("on", b.dataset.ustab === AP.tab); b.setAttribute("aria-pressed", b.dataset.ustab === AP.tab) });
  if (AP.tab === "app") apDraw(); else apPreview(null);
  if (AP.tab === "bk" && window.renderBackup) renderBackup();
}
function usTabs() {
  const us = document.getElementById("us"); if (!us || !me) return;
  const acc = document.createElement("div"); acc.id = "usacc"; while (us.firstChild) acc.appendChild(us.firstChild);
  const strip = document.createElement("div"); strip.className = "subtabs";
  strip.innerHTML = `<button data-ustab="acc">${apAdmin() ? "Users &amp; settings" : "Account"}</button><button data-ustab="app">🎨 Appearance</button>${apAdmin() ? `<button data-ustab="bk">💾 Backup</button>` : ""}`;
  const app = document.createElement("div"); app.id = "usapp";
  const bkp = document.createElement("div"); bkp.id = "usbk"; bkp.hidden = true;
  us.append(strip, acc, app, bkp); if (AP.tab === "bk" && !apAdmin()) AP.tab = "acc"; apShowTab();
}

/* ---------- talking to the server ---------- */
async function apCall(method, url, body, raw) {
  const h = { "X-Requested-With": "recipe-app" };
  if (raw) h["Content-Type"] = raw.type || "application/octet-stream"; else if (body !== undefined) h["Content-Type"] = "application/json";
  const r = await fetch(url, { method, headers: h, credentials: "same-origin", body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
  let d = null; try { d = await r.json() } catch (e) { }
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out") }
  if (!r.ok) throw new Error((d && d.error) || "HTTP " + r.status);
  return d;
}
async function apSaved(b, note) { apApply(b); AP.draft = null; apReloadCss(); apDraw(); apMsg(note) }

/* ---------- events ---------- */
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset && t.dataset.apc) {
    const [mode, c] = t.dataset.apc.split("."); AP.draft[mode][c] = t.value;
    const code = document.querySelector(`[data-aph="${t.dataset.apc}"]`); if (code) code.textContent = t.value;
    apPreview(AP.draft);
    const w = document.getElementById("apwarn"), list = apWarnings(AP.draft); if (w) { w.hidden = !list.length; w.textContent = list.join("; ") }
  } else if (t.id === "apname") AP.draft.name = t.value;
});
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.name === "apmode") { apSetMode(t.value); return }
  if (t.id === "apshow") { AP.draft.showName = t.checked; return }
  if (t.dataset && t.dataset.apfile) {
    const f = t.files && t.files[0]; t.value = ""; if (!f) return;
    apMsg("Uploading…");
    try { await apSaved(await apCall("PUT", "/api/brand/" + t.dataset.apfile, undefined, f), (t.dataset.apfile === "logo" ? "Logo" : "Icon") + " saved.") } catch (x) { apMsg(x.message, true) }
  }
});
document.addEventListener("click", async e => {
  const nav = e.target.closest("nav button"); if (nav) { apPreview(null); AP.draft = null }   // leaving the page drops unsaved colour previews
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "thb") { const next = { auto: "light", light: "dark", dark: "auto" }[apMode()]; apSetMode(next); const r = document.querySelector(`input[name="apmode"][value="${next}"]`); if (r) r.checked = true; return }
  if (b.dataset.ustab) { AP.tab = b.dataset.ustab; apShowTab(); return }
  if (b.dataset.apup) { const f = document.getElementById("apf-" + b.dataset.apup); if (f) f.click(); return }
  if (b.dataset.aprm) { try { await apSaved(await apCall("DELETE", "/api/brand/" + b.dataset.aprm), "Removed.") } catch (x) { apMsg(x.message, true) } return }
  if (b.dataset.apfetch) {
    const k = b.dataset.apfetch, inp = document.querySelector(`[data-apurl="${k}"]`); if (!inp || !inp.value.trim()) { apMsg("Enter a web address first.", true); return }
    apMsg("Fetching…"); b.disabled = true;
    try { await apSaved(await apCall("POST", `/api/brand/${k}/fetch`, { url: inp.value.trim() }), (k === "logo" ? "Logo" : "Icon") + " fetched and saved.") } catch (x) { apMsg(x.message, true); b.disabled = false }
    return;
  }
  if (b.id === "apsave") {
    try { await apSaved(await apCall("PUT", "/api/brand", AP.draft), "Saved. Everyone sees the new look straight away.") } catch (x) { apMsg(x.message, true) }
    return;
  }
  if (b.id === "apreset") {
    if (!AP.arm) { AP.arm = true; b.textContent = "Sure? Back to the original colours"; return }
    AP.arm = false;
    try { await apSaved(await apCall("POST", "/api/brand/reset"), "Back to the original colours and name. The logo and icon were kept.") } catch (x) { apMsg(x.message, true) }
  }
});

/* ---------- start ---------- */
(function () {
  const css = document.createElement("style");
  css.textContent = `.subtabs{display:flex;gap:6px;margin:0 0 12px;border-bottom:1px solid var(--line);padding-bottom:8px;flex-wrap:wrap}
.subtabs button.on{background:var(--acc);color:var(--onacc,#fff);border-color:var(--acc)}
#usapp h4{margin:0 0 6px;font-size:14px}.apgrid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin:8px 0}
.apcol,.appic{border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.apc{flex-direction:row;align-items:center;gap:8px;font:13px system-ui,sans-serif;color:var(--ink);margin:6px 0}.apc input[type=color]{width:44px;height:30px;padding:1px;flex:none;cursor:pointer}.apc span{flex:1}.apc code{font-size:12px;color:var(--mute)}
.aprad{flex-direction:row;align-items:center;gap:6px;font:14px system-ui,sans-serif;color:var(--ink)}
.appre{min-height:48px;display:flex;align-items:center;background:var(--bg);border:1px dashed var(--line);border-radius:8px;padding:8px}
#usapp details{margin-top:6px}#usapp summary{cursor:pointer;font:13px system-ui,sans-serif;color:var(--mute)}`;
  document.head.appendChild(css);
  const ctl = document.querySelector("header .ctl");
  if (ctl) { const b = document.createElement("button"); b.id = "thb"; b.type = "button"; ctl.insertBefore(b, ctl.firstChild); apBtn() }
  apLoad();
})();
