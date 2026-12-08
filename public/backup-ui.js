/* Account → Backup (admins): backups kept on the server, download, restore with a per-item comparison. Server side: backup.js. */
"use strict";
const BK = { ask: null, locs: null, types: {}, form: null, rem: null, files: null, info: null, an: null, msg: "", bad: false, busy: false, arm: false, mode: "merge", def: "current", choices: {}, done: null };
const bkBox = () => document.getElementById("usbk");
const bkSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const bkDate = t => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const bkKind = k => ({ auto: "Nightly", manual: "Manual", "pre-restore": "Before a restore" }[k] || k);
function bkMsg(t, bad) { BK.msg = t; BK.bad = !!bad; const m = document.getElementById("bkmsg"); if (m) { m.textContent = t; m.className = bad ? "warn" : "note" } }
async function bkCall(method, url, body, raw, hdrs) {
  const h = { "X-Requested-With": "recipe-app", ...(hdrs || {}) };
  if (raw) h["Content-Type"] = "application/octet-stream"; else if (body !== undefined) h["Content-Type"] = "application/json";
  const r = await fetch(url, { method, headers: h, credentials: "same-origin", body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
  let d = null; try { d = await r.json() } catch (e) { }
  if (r.status === 401) { location.href = "/login"; throw new Error("Signed out") }
  if (!r.ok) throw Object.assign(new Error((d && d.error) || "HTTP " + r.status), { needs: !!(d && d.needsPassphrase) });
  return d;
}
async function bkLoad() { try { const d = await bkCall("GET", "/api/backup/list"); BK.files = d.files; BK.info = d; const l = await bkCall("GET", "/api/backup/locations"); BK.locs = l.locations; BK.types = l.types } catch (e) { bkMsg(e.message, true) } bkDraw() }
function renderBackup() { BK.encForm = false; BK.ask = null; BK.form = null; BK.rem = null; BK.an = null; BK.done = null; BK.arm = false; bkDraw(); bkLoad() }

function bkList() {
  if (!BK.files) return `<div class="note">Loading…</div>`;
  const s = BK.info && BK.info.schedule;
  let h = `<div class="note" style="margin:0 0 8px">${s ? `A backup is made every night at ${esc(s.time)} (server time) and the newest ${s.keep} are kept. Next one: ${esc(bkDate(s.next))}.` : "Nightly backups are switched off (BACKUP_TIME=off)."} Backups are stored on the server in <code>${esc(BK.info.dir)}</code>.</div>
<div class="row" style="margin-top:0"><button id="bknow" class="pri">Back up now</button>
<label style="flex-direction:row;align-items:center;gap:6px;padding-bottom:6px"><input type="checkbox" id="bklog"> Include sign-in accounts and passwords (keep such a file private)</label></div>`;
  h += BK.files.length ? `<div class="scroll"><table style="min-width:560px"><thead><tr><th>Made</th><th>Kind</th><th>Size</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${BK.files.map(f => `<tr><td data-l="Made">${esc(bkDate(f.at))}</td><td data-l="Kind">${esc(bkKind(f.kind))}${f.encrypted ? " 🔒" : ""}</td><td data-l="Size">${bkSize(f.size)}</td><td style="white-space:nowrap"><a class="btn" href="/api/backup/download/${encodeURIComponent(f.name)}" download>Download</a> <button data-bkopen="${esc(f.name)}">Restore…</button> <button class="del" data-bkdel="${esc(f.name)}">Delete</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="note">No backups yet.</div>`;
  h += `<h3 style="margin:18px 0 4px;font-size:14px">Restore from a file on this computer</h3><div class="row" style="margin-top:0"><button id="bkup">Choose a backup file…</button><input type="file" id="bkfile" accept=".zip,.gz,application/zip,application/gzip" hidden></div>`;
  h += bkEnc() + bkLocs();
  return h;
}
function bkLocs() {
  let h = `<h3 style="margin:22px 0 4px;font-size:14px">Other places to keep backups</h3><div class="note" style="margin:0 0 8px">A copy on the same server is lost with the server. Add S3-compatible storage (AWS, MinIO, Backblaze, Wasabi, Cloudflare R2…), WebDAV (Nextcloud, a NAS…) or Azure Blob Storage, and new backups are copied there automatically. You can browse what is stored there and restore from it.</div>`;
  if (BK.locs && BK.locs.length) h += `<div class="scroll"><table style="min-width:560px"><thead><tr><th>Name</th><th>Kind</th><th>Automatic copies</th><th>Last copy</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${BK.locs.map(l => `<tr><td data-l="Name">${esc(l.name)}</td><td data-l="Kind">${esc(BK.types[l.type] || l.type)}</td><td data-l="Automatic">${l.auto ? "Yes" + (l.keep ? ", newest " + l.keep + " nightly kept" : "") : "No"}</td><td data-l="Last copy">${l.last ? (l.last.ok ? `<span style="color:var(--ok)">✓ ${esc(bkDate(l.last.at))}</span>` : `<span style="color:var(--bad)">✗ ${esc(l.last.error)}</span>`) : "–"}</td><td style="white-space:nowrap"><button data-bkbrowse="${esc(l.id)}">Browse</button> <button data-bkedit="${esc(l.id)}">Edit</button></td></tr>`).join("")}</tbody></table></div>`;
  h += `<div class="row"><button id="bkaddloc">+ Add a location</button></div>`;
  return h;
}
function bkFormView() {
  const f = BK.form, c = f.cfg, T = f.type;
  const inp = (k, lab, ph, cfg = true, type = "text") => `<label>${lab}<input type="${type}" data-bkf="${k}" data-bkcfg="${cfg ? 1 : 0}" value="${esc(cfg ? (c[k] || "") : (f[k] || ""))}" placeholder="${esc(ph || "")}" autocomplete="off"></label>`;
  const sec = (lab, ph) => `<label>${lab}<input type="password" data-bkf="secret" data-bkcfg="0" value="" placeholder="${esc(f.hasSecret ? "(saved: leave empty to keep)" : ph || "")}" autocomplete="new-password"></label>`;
  let h = `<button id="bkformback">← Back</button><h3 style="margin:12px 0 6px;font-size:15px">${f.id ? "Edit" : "Add"} a location</h3>`;
  h += `<div class="row">${f.id ? `<div class="note" style="margin:0">${esc(BK.types[T] || T)}</div>` : `<label>Kind<select id="bkftype">${Object.entries(BK.types).map(([k, v]) => `<option value="${k}"${k === T ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`}${inp("name", "Name", "For example: Nextcloud", false)}</div><div class="row">`;
  if (T === "s3") h += inp("endpoint", "Address (leave empty for Amazon S3)", "https://minio.example.com") + inp("region", "Region", "eu-west-1") + inp("bucket", "Bucket", "my-backups") + inp("prefix", "Folder in the bucket (optional)", "foodcost") + inp("accessKey", "Access key", "") + sec("Secret key", "") + `<label class="aprad"><input type="checkbox" data-bkf="pathStyle" data-bkcfg="1"${c.pathStyle === false ? "" : " checked"}> Path-style addresses (needed by MinIO and most others)</label>`;
  if (T === "webdav") h += inp("url", "Folder address", "https://cloud.example.com/remote.php/dav/files/me/foodcost") + inp("username", "User name", "") + sec("Password (an app password is best)", "");
  if (T === "azure") h += inp("url", "Container address (you may paste the full address with the SAS token)", "https://account.blob.core.windows.net/container") + sec("SAS token (only if not in the address)", "sv=…&sig=…") + inp("prefix", "Folder in the container (optional)", "foodcost");
  h += `</div><div class="row"><label class="aprad"><input type="checkbox" data-bkf="auto" data-bkcfg="0"${f.auto ? " checked" : ""}> Copy every new backup here automatically</label>
<label>Nightly copies to keep here (0 = all)<input type="number" min="0" data-bkf="keep" data-bkcfg="0" value="${esc(f.keep || 0)}" style="width:90px"></label></div>
<div class="row"><label class="aprad"><input type="checkbox" data-bkf="allowPrivate" data-bkcfg="0"${f.allowPrivate ? " checked" : ""}> This server is on my own network (allow private addresses)</label></div>
<div class="note">Keys and passwords are stored encrypted on this server and are never included in a backup. Use a key that may only write to this one place if the service allows it.</div>
<div class="row"><button id="bkftest">Test connection</button><button id="bkfsave" class="pri">Save</button>${f.id ? `<button id="bkfdel" class="del">Remove this location</button>` : ""}</div>`;
  return h;
}
function bkRemView() {
  const r = BK.rem;
  let h = `<button id="bkremback">← Back to the list</button><h3 style="margin:12px 0 4px;font-size:15px">Backups in ${esc(r.loc.name)}</h3>`;
  if (!r.files) return h + `<div class="note">Loading…</div>`;
  h += r.files.length ? `<div class="scroll"><table style="min-width:560px"><thead><tr><th>Made</th><th>Kind</th><th>Size</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${r.files.map(f => `<tr><td data-l="Made">${esc(f.at ? bkDate(f.at) : f.name)}</td><td data-l="Kind">${esc(bkKind(f.kind))}${f.encrypted ? " 🔒" : ""}</td><td data-l="Size">${bkSize(f.size)}</td><td style="white-space:nowrap"><button data-rmopen="${esc(f.name)}">Restore…</button> <a class="btn" href="/api/backup/remote/${esc(r.loc.id)}/download/${encodeURIComponent(f.name)}" download>Download</a> <button data-rmfetch="${esc(f.name)}">Copy to this server</button> <button class="del" data-rmdel="${esc(f.name)}">Delete</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="note">No backups found here.</div>`;
  const loc = (BK.files || []);
  if (loc.length) h += `<div class="row"><label>Copy a backup from this server to here<select id="bkpushsel">${loc.map(f => `<option value="${esc(f.name)}">${esc(bkDate(f.at))} · ${esc(bkKind(f.kind))}</option>`).join("")}</select></label><button id="bkpush">Copy here</button></div>`;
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
function bkAskView() {
  return `<div class="row" style="margin:0 0 12px;padding:10px;border:1px solid var(--line);border-radius:8px"><label>This backup is encrypted. Passphrase<input type="password" id="bkaskpw" autocomplete="off"></label><button id="bkaskgo" class="pri">Open</button><button id="bkaskno">Cancel</button></div>`;
}
function bkEnc() {
  const on = BK.info && BK.info.encryption;
  if (BK.encForm) return `<h3 style="margin:22px 0 4px;font-size:14px">Encryption</h3><div class="row"><label>${on ? "New passphrase" : "Passphrase (at least 8 characters)"}<input type="password" id="bkpw1" autocomplete="new-password"></label><label>Again<input type="password" id="bkpw2" autocomplete="new-password"></label><button id="bkencsave" class="pri">Save</button><button id="bkenccancel">Cancel</button></div><div class="warn">Write the passphrase down somewhere safe. Without it an encrypted backup can never be opened. Backups made before this stay as they are.</div>`;
  return `<h3 style="margin:22px 0 4px;font-size:14px">Encryption</h3><div class="note" style="margin:0 0 8px">${on ? "New backups are encrypted with your passphrase (AES-256), also the copies sent to other places. The server keeps the passphrase encrypted so nightly backups can run; to restore on another server you type it in." : "Backups are not encrypted. Add a passphrase to encrypt new backups, which is wise when they are copied to storage you don't fully control."}</div><div class="row" style="margin-top:0"><button id="bkencset">${on ? "Change passphrase" : "Set a passphrase"}</button>${on ? `<button id="bkencoff" class="del">Turn encryption off</button>` : ""}</div>`;
}
function bkDraw() {
  const box = bkBox(); if (!box) return;
  box.innerHTML = `<h2 style="font-size:16px;margin:0 0 6px">Backup and restore</h2>` + (BK.ask ? bkAskView() : "") + (BK.done ? bkDone() : BK.an ? bkCompare() : BK.form ? bkFormView() : BK.rem ? bkRemView() : bkList()) + `<div id="bkmsg" class="${BK.bad ? "warn" : "note"}">${esc(BK.msg)}</div>`;
}
function bkRead() {
  const f = BK.form;
  document.querySelectorAll("#usbk [data-bkf]").forEach(el => { const k = el.dataset.bkf, v = el.type === "checkbox" ? el.checked : el.value; if (el.dataset.bkcfg === "1") f.cfg[k] = v; else f[k] = v });
  const t = document.getElementById("bkftype"); if (t) f.type = t.value;
  return { id: f.id || undefined, type: f.type, name: f.name, cfg: f.cfg, secret: f.secret || "", auto: !!f.auto, keep: f.keep, allowPrivate: !!f.allowPrivate };
}
async function bkBrowse(id) {
  const loc = BK.locs.find(l => l.id === id); BK.rem = { loc, files: null }; bkDraw(); bkMsg("");
  try { BK.rem.files = (await bkCall("GET", `/api/backup/remote/${id}/list`)).files } catch (e) { BK.rem.files = []; bkMsg(e.message, true) }
  bkDraw();
}
async function bkAnalyse(make, pw) {
  bkMsg("Reading the backup…");
  try { BK.ask = null; BK.an = await make(pw); BK.choices = {}; BK.def = "current"; BK.arm = false; bkMsg(""); bkDraw() } catch (e) { if (e.needs) { BK.ask = { make, bad: !!pw }; bkDraw(); bkMsg(e.message, !!pw) } else bkMsg(e.message, true) }
}
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.id === "bkftype") { const d = bkRead(); BK.form = { type: d.type, name: d.name, cfg: {}, auto: d.auto, keep: d.keep, allowPrivate: d.allowPrivate }; bkDraw(); return }
  if (t.name === "bkmode") { BK.mode = t.value; BK.arm = false; bkDraw(); return }
  if (t.dataset && t.dataset.bkc) { BK.choices[t.dataset.bkc] = t.value; return }
  if (t.id === "bkfile") { const f = t.files && t.files[0]; t.value = ""; if (f) bkAnalyse(pw => bkCall("PUT", "/api/backup/upload", undefined, f, pw ? { "X-Passphrase": encodeURIComponent(pw) } : undefined)) }
});
document.addEventListener("click", async e => {
  const b = e.target.closest("#usbk button"); if (!b) return;
  if (b.id === "bknow") { b.disabled = true; bkMsg("Backing up…"); try { const r = await bkCall("POST", "/api/backup/create", { logins: document.getElementById("bklog").checked }); await bkLoad(); bkMsg("Backup saved: " + r.name + (r.remote && r.remote.length ? ". Copies: " + r.remote.map(x => x.name + (x.ok ? " ✓" : " ✗ " + x.error)).join("; ") : "")) } catch (x) { bkMsg(x.message, true); b.disabled = false } return }
  if (b.id === "bkaskgo") { const ask = BK.ask, pw = document.getElementById("bkaskpw").value; if (pw) bkAnalyse(ask.make, pw); return }
  if (b.id === "bkaskno") { BK.ask = null; bkMsg(""); bkDraw(); return }
  if (b.id === "bkencset") { BK.encForm = true; bkDraw(); return }
  if (b.id === "bkenccancel") { BK.encForm = false; bkMsg(""); bkDraw(); return }
  if (b.id === "bkencsave") { try { await bkCall("POST", "/api/backup/encryption", { passphrase: document.getElementById("bkpw1").value, again: document.getElementById("bkpw2").value }); BK.encForm = false; await bkLoad(); bkMsg("New backups are now encrypted.") } catch (x) { bkMsg(x.message, true) } return }
  if (b.id === "bkencoff") { if (b.dataset.arm !== "1") { b.dataset.arm = "1"; b.textContent = "Sure? New backups will be readable by anyone with the file"; return } try { await bkCall("DELETE", "/api/backup/encryption"); await bkLoad(); bkMsg("Encryption is off for new backups.") } catch (x) { bkMsg(x.message, true) } return }
  if (b.id === "bkaddloc") { BK.form = { type: "s3", name: "", cfg: {}, auto: true, keep: 14, allowPrivate: false }; bkMsg(""); bkDraw(); return }
  if (b.dataset.bkedit) { const l = BK.locs.find(x => x.id === b.dataset.bkedit); BK.form = { id: l.id, type: l.type, name: l.name, cfg: { ...l.cfg }, auto: l.auto, keep: l.keep, allowPrivate: l.allowPrivate, hasSecret: l.hasSecret }; bkMsg(""); bkDraw(); return }
  if (b.id === "bkformback") { BK.form = null; bkMsg(""); bkDraw(); return }
  if (b.id === "bkftest") { const d = bkRead(); b.disabled = true; bkMsg("Testing…"); try { const r = await bkCall("POST", "/api/backup/locations/test", d); bkMsg("Connection works (" + r.files + " items found).") } catch (x) { bkMsg(x.message, true) } b.disabled = false; return }
  if (b.id === "bkfsave") { const d = bkRead(); b.disabled = true; try { await bkCall("POST", "/api/backup/locations", d); BK.form = null; await bkLoad(); bkMsg("Saved.") } catch (x) { bkMsg(x.message, true); b.disabled = false } return }
  if (b.id === "bkfdel") { if (b.dataset.arm !== "1") { b.dataset.arm = "1"; b.textContent = "Sure? (the files there stay)"; return } try { await bkCall("DELETE", "/api/backup/locations/" + BK.form.id); BK.form = null; await bkLoad(); bkMsg("Removed.") } catch (x) { bkMsg(x.message, true) } return }
  if (b.dataset.bkbrowse) { bkBrowse(b.dataset.bkbrowse); return }
  if (b.id === "bkremback") { BK.rem = null; bkMsg(""); bkDraw(); return }
  if (b.dataset.rmopen) { { const f = b.dataset.rmopen, id = BK.rem.loc.id; bkAnalyse(pw => bkCall("POST", `/api/backup/remote/${id}/analyse`, { file: f, passphrase: pw })) }; return }
  if (b.dataset.rmfetch) { b.disabled = true; try { await bkCall("POST", `/api/backup/remote/${BK.rem.loc.id}/fetch`, { file: b.dataset.rmfetch }); const l = await bkCall("GET", "/api/backup/list"); BK.files = l.files; bkDraw(); bkMsg("Copied to this server.") } catch (x) { bkMsg(x.message, true); b.disabled = false } return }
  if (b.dataset.rmdel) { if (b.dataset.arm !== "1") { b.dataset.arm = "1"; b.textContent = "Sure?"; return } try { await bkCall("DELETE", `/api/backup/remote/${BK.rem.loc.id}/delete/${encodeURIComponent(b.dataset.rmdel)}`); await bkBrowse(BK.rem.loc.id); bkMsg("Deleted.") } catch (x) { bkMsg(x.message, true) } return }
  if (b.id === "bkpush") { b.disabled = true; bkMsg("Copying…"); try { await bkCall("POST", `/api/backup/remote/${BK.rem.loc.id}/push`, { file: document.getElementById("bkpushsel").value }); await bkBrowse(BK.rem.loc.id); bkMsg("Copied.") } catch (x) { bkMsg(x.message, true); b.disabled = false } return }
  if (b.id === "bkup") { document.getElementById("bkfile").click(); return }
  if (b.dataset.bkopen) { { const f = b.dataset.bkopen; bkAnalyse(pw => bkCall("POST", "/api/backup/analyse", { file: f, passphrase: pw })) }; return }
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
