/* Account → Backup (admins): backups kept on the server, download, restore with a per-item comparison. Server side: backup.js. */
"use strict";
const BK = { files: null, info: null, an: null, msg: "", bad: false, busy: false, arm: false, mode: "merge", def: "current", choices: {}, done: null };
const bkBox = () => document.getElementById("usbk");
const bkSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const bkDate = t => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const bkKind = k => ({ auto: "Nightly", manual: "Manual", "pre-restore": "Before a restore" }[k] || k);
function bkMsg(t, bad) { BK.msg = t; BK.bad = !!bad; const m = document.getElementById("bkmsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
async function bkCall(method, url, body, raw) {
  const h = { "X-Requested-With": "recipe-app" };
  if (raw) h["Content-Type"] = "application/octet-stream"; else if (body !== undefined) h["Content-Type"] = "application/json";
  const r = await fetch(url, { method, headers: h, credentials: "same-origin", body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
  let d = null; try { d = await r.json() } catch (e) { }
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out") }
  if (!r.ok) throw new Error((d && d.error) || "HTTP " + r.status);
  return d;
}
async function bkLoad() { try { const d = await bkCall("GET", "/api/backup/list"); BK.files = d.files; BK.info = d; } catch (e) { bkMsg(e.message, true) } bkDraw() }
function renderBackup() { BK.an = null; BK.done = null; BK.arm = false; bkDraw(); bkLoad() }

function bkList() {
  if (!BK.files) return `<div class="note">Loading…</div>`;
  const s = BK.info && BK.info.schedule;
  let h = `<div class="note" style="margin:0 0 8px">${s ? `A backup is made every night at ${esc(s.time)} (server time) and the newest ${s.keep} are kept. Next one: ${esc(bkDate(s.next))}.` : "Nightly backups are switched off (BACKUP_TIME=off)."} Backups are stored on the server in <code>${esc(BK.info.dir)}</code>.</div>
<div class="row" style="margin-top:0"><button id="bknow" class="pri">Back up now</button>
<label style="flex-direction:row;align-items:center;gap:6px;padding-bottom:6px"><input type="checkbox" id="bklog"> Include sign-in accounts and passwords (keep such a file private)</label></div>`;
  h += BK.files.length ? `<div class="scroll"><table style="min-width:560px"><thead><tr><th>Made</th><th>Kind</th><th>Size</th><th></th></tr></thead><tbody>${BK.files.map(f => `<tr><td data-l="Made">${esc(bkDate(f.at))}</td><td data-l="Kind">${esc(bkKind(f.kind))}</td><td data-l="Size">${bkSize(f.size)}</td><td style="white-space:nowrap"><a class="btn" href="/api/backup/download/${encodeURIComponent(f.name)}" download>Download</a> <button data-bkopen="${esc(f.name)}">Restore…</button> <button class="del" data-bkdel="${esc(f.name)}">Delete</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="note">No backups yet.</div>`;
  h += `<h3 style="margin:18px 0 4px;font-size:14px">Restore from a file on this computer</h3><div class="row" style="margin-top:0"><button id="bkup">Choose a backup file…</button><input type="file" id="bkfile" accept=".gz,application/gzip" hidden></div>`;
  return h;
}
function bkCompare() {
  const a = BK.an, i = a.info, tot = Object.values(a.onlyBackup).reduce((x, y) => x + y, 0);
  const types = Object.keys(a.labels).filter(t => a.conflicts.some(c => c.type === t));
  const missing = Object.entries(a.onlyBackup).map(([t, n]) => `${n} ${a.labels[t].toLowerCase()}`).join(", ");
  let h = `<button id="bkback">← Back to the list</button>
<h3 style="margin:12px 0 4px;font-size:15px">Restore from ${esc(a.name)}</h3>
<div class="note" style="margin:0 0 8px">Made ${esc(bkDate(i.createdAt))}. It holds ${i.counts.recipes} recipes, ${i.counts.images} pictures and ${i.counts.docs - i.counts.recipes} other documents. ${a.identical} items are identical to what is here now. ${tot ? `Only in the backup: ${esc(missing)}.` : ""} ${a.newImages ? a.newImages + " pictures are missing here and will be added. " : ""}${a.newUsers && i.includesLogins ? a.newUsers + " accounts will be added." : ""}</div>
<div class="row" style="margin-top:0"><label class="aprad"><input type="radio" name="bkmode" value="merge"${BK.mode === "merge" ? " checked" : ""}> Add and update: keep everything that is not in the backup</label>
<label class="aprad"><input type="radio" name="bkmode" value="replace"${BK.mode === "replace" ? " checked" : ""}> Replace everything with the backup (items not in it are removed)</label></div>`;
  if (BK.mode === "merge") {
    h += a.conflicts.length ? `<div class="row" style="margin-top:10px"><b>${a.conflicts.length} items exist in both and differ.</b> For all of them use: <button data-bkdef="current"${BK.def === "current" ? ' class="on"' : ""}>the current version</button><button data-bkdef="backup"${BK.def === "backup" ? ' class="on"' : ""}>the version from the backup</button></div>
<div class="note" style="margin:0 0 6px">Or choose per item below.</div>` : `<div class="note">Nothing here differs from the backup, so only missing items are added.</div>`;
    h += types.map(t => `<h4 style="margin:12px 0 4px">${esc(a.labels[t])}</h4><div class="scroll"><table style="min-width:560px"><thead><tr><th>Item</th><th>What differs (now → backup)</th><th>Keep</th></tr></thead><tbody>${a.conflicts.filter(c => c.type === t).map(c => { const v = BK.choices[c.id] || BK.def; return `<tr><td data-l="Item">${esc(c.name)}</td><td data-l="Differs" class="note" style="margin:0">${esc(c.diff)}</td><td style="white-space:nowrap"><label class="aprad"><input type="radio" name="bk-${esc(c.id)}" data-bkc="${esc(c.id)}" value="current"${v === "current" ? " checked" : ""}> Current</label> <label class="aprad"><input type="radio" name="bk-${esc(c.id)}" data-bkc="${esc(c.id)}" value="backup"${v === "backup" ? " checked" : ""}> Backup</label></td></tr>` }).join("")}</tbody></table></div>`).join("");
  } else h += `<div class="warn">Everything in the app (recipes, prices, vendors, menu, inventory, pictures, settings) will be replaced by the backup. Sign-in accounts are kept.</div>`;
  h += `<div class="note">A safety copy of the current data is saved first, so you can undo a restore from the list.</div>
<div class="row"><button id="bkgo" class="${BK.mode === "replace" ? "del" : "pri"}">${BK.arm ? "Sure? Restore now" : "Restore"}</button></div>`;
  return h;
}
function bkDone() {
  const d = BK.done, n = o => Object.entries(o).map(([t, c]) => `${c} ${t}${c === 1 ? "" : "s"}`).join(", ") || "none";
  return `<h3 style="margin:0 0 6px;font-size:15px">Restore finished</h3><div class="note" style="color:var(--ok)">Added: ${esc(n(d.added))}. Replaced with the backup's version: ${esc(n(d.replaced))}. Kept the current version: ${d.kept}. ${d.images} pictures${d.users ? ", " + d.users + " accounts" : ""} added.</div>
<div class="note">The data before the restore is saved as <code>${esc(d.safetyCopy)}</code>. Reload the page to see everything.</div><div class="row"><button class="pri" id="bkreload">Reload now</button><button id="bkback">Back to the list</button></div>`;
}
function bkDraw() {
  const box = bkBox(); if (!box) return;
  box.innerHTML = `<h2 style="font-size:16px;margin:0 0 6px">Backup and restore</h2>` + (BK.done ? bkDone() : BK.an ? bkCompare() : bkList()) + `<div id="bkmsg" class="${BK.bad ? "warn" : "note"}">${esc(BK.msg)}</div>`;
}
async function bkAnalyse(p) {
  bkMsg("Reading the backup…");
  try { BK.an = await p; BK.choices = {}; BK.def = "current"; BK.arm = false; bkMsg(""); bkDraw() } catch (e) { bkMsg(e.message, true) }
}
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.name === "bkmode") { BK.mode = t.value; BK.arm = false; bkDraw(); return }
  if (t.dataset && t.dataset.bkc) { BK.choices[t.dataset.bkc] = t.value; return }
  if (t.id === "bkfile") { const f = t.files && t.files[0]; t.value = ""; if (f) bkAnalyse(bkCall("PUT", "/api/backup/upload", undefined, f)) }
});
document.addEventListener("click", async e => {
  const b = e.target.closest("#usbk button"); if (!b) return;
  if (b.id === "bknow") { b.disabled = true; bkMsg("Backing up…"); try { const r = await bkCall("POST", "/api/backup/create", { logins: document.getElementById("bklog").checked }); await bkLoad(); bkMsg("Backup saved: " + r.name) } catch (x) { bkMsg(x.message, true); b.disabled = false } return }
  if (b.id === "bkup") { document.getElementById("bkfile").click(); return }
  if (b.dataset.bkopen) { bkAnalyse(bkCall("POST", "/api/backup/analyse", { file: b.dataset.bkopen })); return }
  if (b.dataset.bkdel) { if (b.dataset.arm !== "1") { b.dataset.arm = "1"; b.textContent = "Sure?"; return } try { await bkCall("DELETE", "/api/backup/file/" + encodeURIComponent(b.dataset.bkdel)); await bkLoad(); bkMsg("Deleted.") } catch (x) { bkMsg(x.message, true) } return }
  if (b.id === "bkback") { BK.an = null; BK.done = null; BK.arm = false; bkMsg(""); bkLoad(); return }
  if (b.dataset.bkdef) { BK.def = b.dataset.bkdef; BK.choices = {}; bkDraw(); return }
  if (b.id === "bkreload") { location.reload(); return }
  if (b.id === "bkgo") {
    if (!BK.arm) { BK.arm = true; b.textContent = "Sure? Restore now"; return }
    b.disabled = true; bkMsg("Restoring…");
    try { BK.done = await bkCall("POST", "/api/backup/restore", { id: BK.an.id, mode: BK.mode, defaultChoice: BK.def, choices: BK.choices }); BK.an = null; BK.arm = false; bkMsg(""); bkDraw() } catch (x) { bkMsg(x.message, true); BK.arm = false; b.disabled = false }
  }
});
(function () {
  const css = document.createElement("style");
  css.textContent = `#usbk a.btn{display:inline-block;padding:7px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);text-decoration:none;font:14px system-ui,sans-serif}
#usbk button.on{background:var(--acc);color:var(--onacc,#fff);border-color:var(--acc)}#usbk code{word-break:break-all}`;
  document.head.appendChild(css);
})();
