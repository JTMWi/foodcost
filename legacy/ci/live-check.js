"use strict";
/* Checks the external services against a RUNNING foodcost, using the app's own "Test" endpoints.
   Nothing is saved or changed: backup locations are tested from the config file without being stored.
   Usage:  FC_URL=http://localhost:3000 FC_USER=admin FC_PASS=... node ci/live-check.js [ci/live-check.json]
   The config file (see ci/live-check.example.json) lists only the services you want tested; the rest are skipped.
   Secrets stay in your own file and your own shell: this script never prints them. */
const fs = require("fs");
const base = (process.env.FC_URL || "http://127.0.0.1:3000").replace(/\/$/, ""), H = { "X-Requested-With": "recipe-app", "Content-Type": "application/json" };
const cfg = fs.existsSync(process.argv[2] || "ci/live-check.json") ? JSON.parse(fs.readFileSync(process.argv[2] || "ci/live-check.json", "utf8")) : {};
let fails = 0, skips = 0, ck = "";
const say = (st, name, x) => { if (st === "FAIL") fails++; if (st === "SKIP") skips++; console.log(st + " " + name + (x ? "  -> " + String(x).slice(0, 300) : "")); };
const call = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: { ...H, Cookie: ck }, body: b === undefined ? undefined : JSON.stringify(b) });
  let j = null; try { j = await r.json(); } catch { } return { s: r.status, j };
};
const test = async (name, fn) => { try { const r = await fn(); if (r === "skip") say("SKIP", name, "not configured"); else if (r && r.ok === false) say("FAIL", name, r.error || JSON.stringify(r)); else say("PASS", name, r && r.ms != null ? r.ms + " ms" : ""); } catch (e) { say("FAIL", name, e.message); } };
(async () => {
  const r0 = await fetch(base + "/api/login", { method: "POST", headers: H, body: JSON.stringify({ username: process.env.FC_USER, password: process.env.FC_PASS, code: process.env.FC_CODE }) });
  if (!r0.ok) { console.log("FAIL sign-in to " + base + " (HTTP " + r0.status + "). Set FC_URL, FC_USER, FC_PASS (and FC_CODE if two-factor is on); the account must be an admin."); process.exit(1); }
  ck = (r0.headers.get("set-cookie") || "").split(";")[0];
  await test("USDA FoodData Central", async () => (await call("POST", "/api/v1/nutrition/test", { source: "usda", ...(cfg.usdaKey ? { key: cfg.usdaKey } : {}) })).j);
  await test("Open Food Facts text search", async () => (await call("POST", "/api/v1/nutrition/test", { source: "off" })).j);
  await test("Mealie", async () => cfg.mealie ? (await call("POST", "/api/v1/import/mealie/test", cfg.mealie)).j : "skip");
  for (const [id, body] of Object.entries(cfg.barcode || {})) await test("Barcode service " + id, async () => (await call("POST", "/api/v1/inventory/providers/" + encodeURIComponent(id) + "/test", body)).j);
  if (!cfg.barcode) say("SKIP", "Barcode services", "not configured");
  for (const l of cfg.backupLocations || []) await test("Backup location " + (l.name || l.type), async () => { const r = await call("POST", "/api/backup/locations/test", l); return r.s === 200 ? (r.j.ok === false ? r.j : { ok: true, ms: r.j.ms }) : { ok: false, error: (r.j && r.j.error) || "HTTP " + r.s }; });
  if (!cfg.backupLocations) say("SKIP", "Backup locations", "not configured");
  const inv = (await call("GET", "/api/v1/invoices/settings")).j;
  await test("Invoice reader: Tesseract", async () => inv && inv.ocr && inv.ocr.enabled ? { ok: !!inv.ocr.installed, error: inv.ocr.error || "enabled but not installed yet (it installs in the background after a restart)" } : "skip");
  await test("Invoice reader: AI", async () => inv && inv.ai && inv.ai.keySet ? { ok: true } : "skip");
  console.log(`\n${fails} failed, ${skips} skipped.`); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.message); process.exit(1); });
