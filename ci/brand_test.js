"use strict";
/* Appearance (name, logo, icon, colours), end to end with a stand-in web site and one real app server. Needs Node 24 only:
     node ci/brand_test.js */
const http = require("http"), path = require("path"), os = require("os"), fs = require("fs"), zlib = require("zlib");
const { spawn } = require("child_process");
let fails = 0;
const ok = (n, c, x) => { if (c) console.log("PASS " + n); else { fails++; console.log("FAIL " + n + (x !== undefined ? "  -> " + JSON.stringify(x) : "")); } };
const eq = (n, a, b) => ok(n, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b });
const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let r = 0xffffffff; for (const x of b) r = t[(r ^ x) & 255] ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0; };
const png = (w, h, rgb = [180, 72, 31]) => {
  const ch = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill(rgb).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ch("IHDR", ih), ch("IDAT", zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), ch("IEND", Buffer.alloc(0))]);
};
const ICON = png(200, 200), SMALL = png(64, 64), WIDE = png(256, 128), LOGO = png(300, 80, [20, 90, 160]);

const site = http.createServer((q, r) => {
  const u = q.url;
  if (u === "/icon.png") { r.writeHead(200, { "Content-Type": "image/png" }); return r.end(ICON); }
  if (u === "/logo.png") { r.writeHead(200, { "Content-Type": "image/png" }); return r.end(LOGO); }
  if (u === "/small.png") { r.writeHead(200, { "Content-Type": "image/png" }); return r.end(SMALL); }
  if (u === "/page") { r.writeHead(200, { "Content-Type": "text/html" }); return r.end(`<html><head><link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/icon.png"><meta property="og:image" content="/logo.png"></head></html>`); }
  if (u === "/empty") { r.writeHead(200, { "Content-Type": "text/html" }); return r.end("<html><head></head></html>"); }
  r.writeHead(404); r.end();
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brand-")), root = path.join(__dirname, "..");
const start = (port, allow) => new Promise((resolve, reject) => {
  const p = spawn("node", ["server.js"], { cwd: root, env: { ...process.env, PORT: String(port), SQLITE_PATH: path.join(tmp, "db" + port), ADMIN_USER: "admin", ADMIN_PASSWORD: "adminpass1", BARCODE_ALLOW_PRIVATE: allow ? "true" : "false" } });
  const t0 = Date.now();
  (async function w() { try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return resolve(p); } catch { } if (Date.now() - t0 > 15000) { p.kill(); return reject(new Error("server did not start")); } setTimeout(w, 200); })();
});

(async () => {
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const SITE = `http://127.0.0.1:${site.address().port}`;
  const app = await start(3241, true), app2 = await start(3242, false);
  const B = "http://127.0.0.1:3241", H = { "X-Requested-With": "recipe-app" };
  try {
    const login = async (base, u, p) => { const r = await fetch(base + "/api/login", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ username: u, password: p }) }); return (r.headers.get("set-cookie") || "").split(";")[0]; };
    const cookie = await login(B, "admin", "adminpass1");
    const adm = async (method, p, body, raw, base = B, ck = cookie) => {
      const h = { ...H, Cookie: ck }; if (raw) h["Content-Type"] = "application/octet-stream"; else if (body !== undefined) h["Content-Type"] = "application/json";
      const r = await fetch(base + p, { method, headers: h, body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
      const buf = Buffer.from(await r.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { }
      return { status: r.status, json, buf, type: r.headers.get("content-type") };
    };
    const anon = async (p) => { const r = await fetch(B + p); const buf = Buffer.from(await r.arrayBuffer()); return { status: r.status, text: buf.toString(), buf, type: r.headers.get("content-type") }; };

    // ----- defaults, public
    let a = await anon("/api/brand");
    ok("brand is readable without signing in", a.status === 200);
    const d = JSON.parse(a.text);
    eq("default name and no pictures", [d.name, d.logo, d.icon], ["foodcost", null, null]);
    a = await anon("/theme.css"); ok("theme.css without changes only has a comment", a.status === 200 && a.type.startsWith("text/css") && !a.text.includes("--acc"), a.text);
    a = await anon("/manifest.webmanifest"); ok("manifest is the built-in one", JSON.parse(a.text).name === "foodcost" && JSON.parse(a.text).icons.length === 2);
    const builtin = await anon("/icon-192.png"); ok("built-in icon is served", builtin.status === 200 && builtin.type === "image/png");

    // ----- colours and name
    let r = await adm("PUT", "/api/brand", { name: "Chez <b>Jo</b>", light: { acc: "#112233", bg: "not a colour" }, dark: { acc: "#ffcc00", ink: "#EEEEEE" } });
    eq("name is cleaned of angle brackets", r.json.name, "Chez bJo/b");
    eq("invalid colour is ignored", r.json.light.bg, "#faf7f2");
    a = await anon("/theme.css");
    ok("light accent in theme.css", a.text.includes("--acc:#112233"), a.text);
    ok("white text on a dark accent", /:root\{[^}]*--acc:#112233[^}]*--onacc:#ffffff/.test(a.text), a.text);
    ok("dark set is written for auto and forced dark", a.text.includes('@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){') && a.text.includes(':root[data-theme="dark"]{') && a.text.includes("--acc:#ffcc00") && a.text.includes("--ink:#eeeeee"), a.text);
    ok("dark text on a light accent", a.text.includes("--onacc:#1a1411"), a.text);
    a = await anon("/manifest.webmanifest"); const man = JSON.parse(a.text);
    eq("manifest follows the name and accent", [man.name, man.theme_color], ["Chez bJo/b", "#112233"]);
    r = await adm("PUT", "/api/brand", { light: { acc: "#112233" } }); eq("a partial update keeps the other values", [r.json.dark.acc, r.json.name], ["#ffcc00", "Chez bJo/b"]);

    // ----- icon
    r = await adm("PUT", "/api/brand/icon", undefined, SMALL); ok("icon smaller than 192 px refused", r.status === 422 && /192/.test(r.json.error), r);
    r = await adm("PUT", "/api/brand/icon", undefined, WIDE); ok("icon that isn't square refused", r.status === 422 && /square/.test(r.json.error), r);
    r = await adm("PUT", "/api/brand/icon", undefined, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')); ok("SVG refused", r.status === 415, r);
    r = await adm("PUT", "/api/brand/icon", undefined, ICON); ok("square 200 px PNG accepted", r.status === 200 && r.json.icon && r.json.icon.w === 200, r);
    a = await anon("/icon-192.png"); ok("home-screen icon file is now the custom one", a.buf.equals(ICON));
    a = await anon("/brand/icon"); ok("icon is public", a.status === 200 && a.buf.equals(ICON));
    a = await anon("/manifest.webmanifest"); ok("manifest points to the custom icon", JSON.parse(a.text).icons[0].sizes === "200x200" && JSON.parse(a.text).icons[0].src.startsWith("/brand/icon"), a.text);

    // ----- logo
    r = await adm("PUT", "/api/brand/logo", undefined, LOGO); ok("logo accepted", r.status === 200 && r.json.logo.url.startsWith("/brand/logo"), r);
    a = await anon("/brand/logo"); ok("logo is public and unchanged", a.status === 200 && a.buf.equals(LOGO));
    r = await adm("DELETE", "/api/brand/logo"); ok("logo removed", r.status === 200 && r.json.logo === null);
    a = await anon("/brand/logo"); ok("removed logo is gone", a.status === 404);

    // ----- fetch from a web address
    r = await adm("POST", "/api/brand/logo/fetch", { url: SITE + "/logo.png" }); ok("logo from a picture address", r.status === 200 && r.json.logo, r);
    a = await anon("/brand/logo"); ok("fetched logo bytes", a.buf.equals(LOGO));
    await adm("DELETE", "/api/brand/icon");
    r = await adm("POST", "/api/brand/icon/fetch", { url: SITE + "/page" }); ok("icon found on a web page (apple-touch-icon)", r.status === 200 && r.json.icon && r.json.icon.w === 200, r);
    await adm("DELETE", "/api/brand/logo");
    r = await adm("POST", "/api/brand/logo/fetch", { url: SITE + "/page" }); ok("logo found on a web page (og:image)", r.status === 200 && r.json.logo, r);
    r = await adm("POST", "/api/brand/icon/fetch", { url: SITE + "/small.png" }); ok("fetched icon that is too small is refused", r.status === 422, r);
    r = await adm("POST", "/api/brand/icon/fetch", { url: SITE + "/empty" }); ok("page without pictures explained", r.status === 422 && /No usable picture/.test(r.json.error), r);
    r = await adm("POST", "/api/brand/icon/fetch", { url: "ftp://x" }); ok("only http(s) addresses", r.status === 400, r);
    r = await adm("POST", "/api/brand/icon/fetch", { url: "nonsense" }); ok("nonsense address refused", r.status === 400, r);
    const ck2 = await login("http://127.0.0.1:3242", "admin", "adminpass1");
    r = await adm("POST", "/api/brand/logo/fetch", { url: SITE + "/logo.png" }, undefined, "http://127.0.0.1:3242", ck2); ok("private addresses are refused unless allowed", r.status === 502, r);

    // ----- roles
    r = await adm("POST", "/api/users", { username: "mgr", name: "Mia", role: "manager", password: "managerpass1" }); ok("manager created", r.status < 300, r);
    const mck = await login(B, "mgr", "managerpass1");
    r = await adm("PUT", "/api/brand", { name: "Hacked" }, undefined, B, mck); eq("a manager can't change the look", r.status, 403);
    r = await adm("PUT", "/api/brand/logo", undefined, LOGO, B, mck); eq("nor upload a logo", r.status, 403);
    r = await adm("POST", "/api/brand/reset", undefined, undefined, B, mck); eq("nor reset it", r.status, 403);
    a = await anon("/api/brand"); ok("but everyone can read it", a.status === 200 && JSON.parse(a.text).name === "Chez bJo/b");
    r = await fetch(B + "/api/brand", { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" }); ok("changes need the app's own header (CSRF)", r.status === 403);

    // ----- reset keeps pictures, restores colours
    r = await adm("POST", "/api/brand/reset"); eq("reset restores the name and colours", [r.json.name, r.json.light.acc, r.json.dark.acc], ["foodcost", "#b4481f", "#f08a5d"]);
    ok("reset keeps the logo", !!r.json.logo);
    a = await anon("/theme.css"); ok("theme.css is plain again", !a.text.includes("--acc"), a.text);

    // ----- pages link to the theme
    a = await anon("/login"); ok("sign-in page loads the theme and the brand", a.text.includes("/theme.css") && a.text.includes("/api/brand"));
    r = await adm("GET", "/"); ok("main page loads the theme and the appearance script", r.buf.toString().includes("/theme.css") && r.buf.toString().includes("appearance-ui.js"));
  } finally { app.kill(); app2.kill(); site.close(); }
  console.log(fails ? "FAILED: " + fails : "ALL PASSED");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e); process.exit(1); });
