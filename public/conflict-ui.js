/* Edit conflicts: another person saved a document this page also has open. The server refused our save (409), so nothing was
   overwritten. The banner lets the person reload the latest version, or keep editing and replace it on purpose. */
(function () {
  const $c = (s) => document.querySelector(s);
  const names = { _prices: "the price list", _vendors: "the vendor list", _menu: "the menu" };
  const label = (id) => names[id] || "this recipe";
  const ago = (t) => { try { return new Date(t).toLocaleString([], { dateStyle: "short", timeStyle: "short" }); } catch (e) { return ""; } };
  function css() {
    if ($c("#cfcss")) return;
    const s = document.createElement("style"); s.id = "cfcss";
    s.textContent = "#cfb{position:fixed;left:50%;transform:translateX(-50%);top:10px;z-index:60;max-width:min(560px,calc(100vw - 20px));background:var(--card);color:var(--ink);border:2px solid var(--bad);border-radius:10px;padding:12px 14px;box-shadow:0 6px 24px rgba(0,0,0,.25);font:14px system-ui,sans-serif}#cfb b{color:var(--bad)}#cfb .row{margin:8px 0 0;display:flex;gap:8px;flex-wrap:wrap}";
    document.head.appendChild(s);
  }
  /* The price list is saved as a patch; the server named the ingredients someone else changed meanwhile. */
  window.onPriceConflict = function (d) {
    css();
    let b = $c("#cfb");
    if (!b) { b = document.createElement("div"); b.id = "cfb"; b.setAttribute("role", "alertdialog"); b.setAttribute("aria-label", "Edit conflict"); document.body.appendChild(b); }
    const who = d.by ? esc(d.by) : "Someone else", names = (d.keys || []).slice(0, 4).map(esc).join(", ") + ((d.keys || []).length > 4 ? " and more" : "");
    b.innerHTML = `<b>Not saved.</b> ${who} changed ${names} in the price list after you opened it. Your other changes are waiting too; nothing was overwritten.
<div class="row"><button class="pri" id="cfr">Reload the latest version</button><button id="cfk">Keep my version of ${(d.keys || []).length === 1 ? "it" : "them"} and replace theirs</button><button id="cfx">Decide later</button></div>
<div class="note" style="margin:6px 0 0">Reloading discards your unsaved changes to the price list.</div>`;
    b.querySelector("#cfr").onclick = () => location.reload();
    b.querySelector("#cfk").onclick = () => {
      const cb = (d.current || {}).book || {}, cg = (d.current || {}).groups || {};
      for (const k of Object.keys(cb)) { if (cb[k]) PB0.book[k] = cb[k]; else delete PB0.book[k]; }
      for (const k of Object.keys(cg)) { if (cg[k]) PB0.groups[k] = cg[k]; else delete PB0.groups[k]; }
      b.remove(); status("Saving…"); saveBook();
    };
    b.querySelector("#cfx").onclick = () => b.remove();
    b.querySelector("#cfr").focus();
  };
  window.onDocConflict = function (c) {
    css();
    let b = $c("#cfb");
    if (!b) { b = document.createElement("div"); b.id = "cfb"; b.setAttribute("role", "alertdialog"); b.setAttribute("aria-label", "Edit conflict"); document.body.appendChild(b); }
    const who = c.by ? esc(c.by) : "Someone else";
    b.innerHTML = `<b>Not saved.</b> ${who} saved ${esc(label(c.id))} at ${esc(ago(c.at))}, after you opened it. Nothing was overwritten.
<div class="row"><button class="pri" id="cfr">Reload the latest version</button><button id="cfk">Keep my version and replace theirs</button><button id="cfx">Decide later</button></div>
<div class="note" style="margin:6px 0 0">Reloading discards your unsaved changes to ${esc(label(c.id))}.</div>`;
    b.querySelector("#cfr").onclick = () => location.reload();
    b.querySelector("#cfk").onclick = () => { DV[c.id] = c.version; b.remove(); if (typeof status === "function") status("Saving…"); const f = c.id === "_prices" ? window.saveBook : c.id === "_menu" ? window.saveMenu : c.id === "_vendors" ? window.saveVendors : null; if (f) f(); else if (typeof cur !== "undefined" && cur && cur.id === c.id) queueSave(); };
    b.querySelector("#cfx").onclick = () => b.remove();
    b.querySelector("#cfr").focus();
    setTimeout(() => { if (typeof status === "function") status("Conflict: not saved"); }, 0); /* after the save code has put its own message */
  };
})();
