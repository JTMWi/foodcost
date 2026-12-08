/* Two-step sign-in (Account tab): turn it on with an authenticator app, recovery codes, turn it off; admins can reset someone else's.
   Server side: twofactor.js and the /api/me/2fa routes in server.js. */
"use strict";
const SEC2 = { st: null, setup: null, codes: null, msg: "", bad: false };
function secMsg(t, bad) { SEC2.msg = t; SEC2.bad = !!bad; const m = document.getElementById("tfamsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
async function secLoad() { try { SEC2.st = await api("GET", "/api/me/2fa") } catch (e) { SEC2.st = null } }
async function secRender() {
  const host = document.getElementById("us"); if (!host || !me || me.open) return;
  let el = document.getElementById("tfa"); if (!el) { el = document.createElement("div"); el.id = "tfa"; host.appendChild(el) }
  if (!SEC2.st) await secLoad();
  const st = SEC2.st || { enabled: false, recoveryLeft: 0 };
  const codes = SEC2.codes ? `<div class="nup" style="margin:8px 0"><b>Recovery codes</b><div class="note" style="margin:4px 0">Keep these somewhere safe. Each works once if you lose your phone. They are not shown again.</div><pre id="tfacodes" style="font:14px ui-monospace,monospace;margin:4px 0;white-space:pre-wrap">${esc(SEC2.codes.join("\n"))}</pre><button id="tfadone">I have saved them</button></div>` : "";
  let body;
  if (SEC2.setup) body = `<div class="note" style="margin:0 0 6px">1. In your authenticator app (for example Aegis, 2FAS, Google Authenticator or Microsoft Authenticator) add an account with <b>enter a setup key</b> and type this key (time based):</div>
<div style="font:16px ui-monospace,monospace;margin:4px 0;user-select:all" id="tfakey">${esc(SEC2.setup.secret)}</div>
<div class="note" style="margin:4px 0">On a phone you can also <a href="${esc(SEC2.setup.uri)}">open the setup link</a> to add it directly.</div>
<div class="note" style="margin:8px 0 4px">2. Enter the 6-digit code the app shows now.</div>
<div class="row"><label>Code<input id="tfacode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" style="width:120px"></label><button id="tfaon" class="pri">Turn on</button><button id="tfacancel">Cancel</button></div>`;
  else if (st.enabled) body = `<div class="note" style="margin:0 0 6px">Two-step sign-in is <b>on</b>. ${st.recoveryLeft} recovery code${st.recoveryLeft === 1 ? "" : "s"} left.</div>
<div class="row"><label>Your password<input id="tfapw" type="password" autocomplete="current-password"></label><label>Code or recovery code<input id="tfacode" autocomplete="one-time-code" style="width:150px"></label></div>
<div class="row"><button id="tfanew">New recovery codes</button><button id="tfaoff" class="del">Turn off</button></div>`;
  else body = `<div class="note" style="margin:0 0 6px">Add a second step to signing in: a code from an authenticator app on your phone. Recommended for admins and managers.</div>
<div class="row"><label>Your password<input id="tfapw" type="password" autocomplete="current-password"></label><button id="tfastart">Set up</button></div>`;
  el.innerHTML = `<h2 style="font-size:16px;margin:18px 0 6px">Two-step sign-in</h2>${codes}${body}<div id="tfamsg" class="${SEC2.bad ? "warn" : "note"}" role="status">${esc(SEC2.msg)}</div><div id="tfaadm"></div>`;
  if (me.role === "admin") secAdmin();
}
async function secAdmin() {
  const box = document.getElementById("tfaadm"); if (!box) return;
  try {
    const us = (await api("GET", "/api/users")).filter(u => u.twofa && u.id !== me.id);
    if (!us.length) return;
    box.innerHTML = `<div class="note" style="margin:10px 0 4px">People with two-step sign-in. If someone lost their phone and recovery codes, reset it; they sign in with their password only and can set it up again.</div>` + us.map(u => `<div class="row" style="margin:2px 0;align-items:center"><span>${esc(u.name || u.username)} (${esc(u.username)})</span><button data-tfareset="${esc(u.id)}" aria-label="Reset two-step sign-in of ${esc(u.username)}">Reset</button></div>`).join("");
  } catch (e) { /* not an admin session */ }
}
document.addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  const v = id => (document.getElementById(id) || {}).value || "";
  try {
    if (b.id === "tfastart") { SEC2.setup = await api("POST", "/api/me/2fa/start", { password: v("tfapw") }); secMsg(""); secRender() }
    else if (b.id === "tfacancel") { SEC2.setup = null; secMsg(""); secRender() }
    else if (b.id === "tfaon") { const r = await api("POST", "/api/me/2fa/enable", { code: v("tfacode") }); SEC2.setup = null; SEC2.codes = r.recovery; SEC2.st = null; secMsg("Two-step sign-in is on. Your other devices were signed out."); secRender() }
    else if (b.id === "tfadone") { SEC2.codes = null; secRender() }
    else if (b.id === "tfaoff") { await api("POST", "/api/me/2fa/disable", { password: v("tfapw"), code: v("tfacode") }); SEC2.st = null; secMsg("Two-step sign-in is off."); secRender() }
    else if (b.id === "tfanew") { const r = await api("POST", "/api/me/2fa/recovery", { password: v("tfapw"), code: v("tfacode") }); SEC2.codes = r.recovery; SEC2.st = null; secMsg("New recovery codes made. The old ones no longer work."); secRender() }
    else if (b.dataset.tfareset) { await api("POST", "/api/users/" + encodeURIComponent(b.dataset.tfareset) + "/2fa/reset"); secMsg("Two-step sign-in was reset."); secRender() }
  } catch (err) { secMsg(err.message, true) }
});
(function () {
  const orig = window.renderUS; if (typeof orig !== "function") return;
  window.renderUS = async function () { const r = await orig.apply(this, arguments); SEC2.st = null; await secRender(); return r };
})();
