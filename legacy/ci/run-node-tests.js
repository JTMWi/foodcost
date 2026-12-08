"use strict";
// Runs every Node suite, each in its own process (the ones that need a server start their own). npm test
// SKIP_OCR=1 skips the Tesseract download in invoice_test.js.
const { spawnSync } = require("child_process");
const path = require("path");
const suites = ["brand_test", "barcode_test", "nutrition_test", "cost_test", "history_test", "pricehist_test", "backup_test", "backup_remote_test", "import_test", "invoice_test", "conflict_test", "subrecipe_test", "allergen_test", "throttle_test", "twofa_test", "hardening_test", "reports_test"];
let bad = [];
for (const s of suites) {
  process.stdout.write(`${s} ... `);
  const r = spawnSync(process.execPath, [path.join(__dirname, s + ".js")], { encoding: "utf8", env: { ...process.env, SKIP_OCR: process.env.SKIP_OCR || "1" } });
  const out = (r.stdout || "") + (r.stderr || "");
  if (r.status === 0) console.log("ok"); else { console.log("FAILED"); bad.push(s); console.log(out.split("\n").filter((l) => /FAIL/.test(l)).slice(0, 8).join("\n")); }
}
console.log(bad.length ? "Failed: " + bad.join(", ") : "All Node suites passed");
process.exit(bad.length ? 1 : 0);
