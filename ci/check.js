"use strict";
// Syntax-checks every server and browser script (no dependencies). Run: npm run check
const { spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const files = [
  ...fs.readdirSync(root).filter((f) => f.endsWith(".js")).map((f) => path.join(root, f)),
  ...fs.readdirSync(path.join(root, "public")).filter((f) => f.endsWith(".js")).map((f) => path.join(root, "public", f)),
  ...fs.readdirSync(__dirname).filter((f) => f.endsWith(".js")).map((f) => path.join(__dirname, f)),
];
let bad = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  if (r.status !== 0) { bad++; console.log("FAIL " + path.relative(root, f) + "\n" + r.stderr); }
}
// Inline scripts in the HTML pages
for (const f of fs.readdirSync(path.join(root, "public")).filter((x) => x.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(root, "public", f), "utf8");
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g; let m, i = 0;
  while ((m = re.exec(html))) {
    i++; const tmp = path.join(require("os").tmpdir(), `check-${process.pid}-${i}.js`);
    fs.writeFileSync(tmp, m[1]);
    const r = spawnSync(process.execPath, ["--check", tmp], { encoding: "utf8" }); fs.unlinkSync(tmp);
    if (r.status !== 0) { bad++; console.log(`FAIL inline script ${i} in public/${f}\n${r.stderr}`); }
  }
}
console.log(bad ? `${bad} file(s) with errors` : `ok: ${files.length} scripts and the inline page scripts parse`);
process.exit(bad ? 1 : 0);
