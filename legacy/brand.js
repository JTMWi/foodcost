"use strict";
/* Appearance: app name, logo, icon and colours (light and dark), stored in the `settings` table.
   Public (no sign-in, no private data): GET /theme.css, /brand/logo, /brand/icon, /api/brand, /manifest.webmanifest and the icon files.
   Admin only: PUT /api/brand, PUT|DELETE|POST /api/brand/logo and /api/brand/icon, POST /api/brand/reset. */
const { getJson } = require("./barcode");

const DEF = {
  name: "foodcost",
  light: { bg: "#faf7f2", card: "#ffffff", ink: "#2a2420", mute: "#6b6058", line: "#e6ded3", acc: "#b4481f", acc2: "#f6e3d8", ok: "#2f7d4f", bad: "#b3261e" },
  dark: { bg: "#1c1917", card: "#26211e", ink: "#f1ebe4", mute: "#a1958a", line: "#3a332e", acc: "#f08a5d", acc2: "#3a2a22", ok: "#6fcf97", bad: "#ff8a80" },
};
const KEYS = Object.keys(DEF.light);
const HEX = /^#[0-9a-f]{6}$/i;
const LOGO_MAX = 1024 * 1024, ICON_MAX = 1024 * 1024;

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const onAcc = (acc) => (lum(acc) > 0.4 ? "#1a1411" : "#ffffff");   // readable text on the accent colour

function cleanColors(src, base) {
  const out = {};
  for (const k of KEYS) {
    const v = src && typeof src[k] === "string" ? src[k].trim().toLowerCase() : "";
    out[k] = HEX.test(v) ? v : base[k];
  }
  return out;
}
function cleanName(v) { const s = String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40); return s || DEF.name; }

function pngSize(b) { return b.length > 24 && b.subarray(12, 16).toString("latin1") === "IHDR" ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null; }

function cssFor(cfg) {
  const vars = (c, base) => KEYS.filter((k) => c[k] !== base[k]).map((k) => `--${k}:${c[k]}`);
  const L = vars(cfg.light, DEF.light), D = vars(cfg.dark, DEF.dark);
  if (cfg.light.acc !== DEF.light.acc) L.push(`--onacc:${onAcc(cfg.light.acc)}`);
  if (cfg.dark.acc !== DEF.dark.acc) D.push(`--onacc:${onAcc(cfg.dark.acc)}`);
  let css = "/* custom colours */\n";
  if (L.length) css += `:root{${L.join(";")}}\n`;
  if (D.length) css += `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${D.join(";")}}}\n:root[data-theme="dark"]{${D.join(";")}}\n`;
  // the light set must also win when the person forces light on a dark device
  if (L.length) css += `:root[data-theme="light"]{${L.join(";")}}\n`;
  return css;
}

function createBrand({ a, fail, send, readJson, readRaw, sniffImage, SEC }) {
  const getS = async (k) => { const r = await a.get("SELECT v FROM settings WHERE k = ?", [k]); return r ? r.v : null; };
  const putS = (k, v) => a.run("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", [k, v]);
  const delS = (k) => a.run("DELETE FROM settings WHERE k = ?", [k]);

  async function load() {
    let s = {}; try { s = JSON.parse((await getS("brand")) || "{}") || {}; } catch { s = {}; }
    return {
      name: cleanName(s.name), showName: s.showName !== false,
      light: cleanColors(s.light, DEF.light), dark: cleanColors(s.dark, DEF.dark),
      logo: s.logo && s.logo.mime ? s.logo : null, icon: s.icon && s.icon.mime ? s.icon : null,
    };
  }
  const save = (cfg) => putS("brand", JSON.stringify(cfg));
  const pub = (cfg) => ({
    name: cfg.name, showName: cfg.showName, light: cfg.light, dark: cfg.dark, defaults: { light: DEF.light, dark: DEF.dark, name: DEF.name },
    logo: cfg.logo ? { url: "/brand/logo?v=" + cfg.logo.v } : null,
    icon: cfg.icon ? { url: "/brand/icon?v=" + cfg.icon.v, w: cfg.icon.w, h: cfg.icon.h } : null,
  });
  const binary = (res, mime, buf) => { res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-cache", ...SEC }); res.end(buf); };
  async function blob(kind) { const v = await getS("brand_" + kind); return v ? Buffer.from(v, "base64") : null; }

  // Take a picture from a web address: the address of the picture itself, or of a page that names one.
  async function fetchPicture(kind, urlStr) {
    let u; try { u = new URL(String(urlStr || "").trim()); } catch { throw fail(400, "Enter a full web address, starting with https://"); }
    if (!/^https?:$/.test(u.protocol)) throw fail(400, "Only http and https addresses work.");
    const get = async (x) => { try { return await getJson(x, { timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 }); } catch (e) { throw fail(502, "Couldn't fetch that address: " + e.message); } };
    let r = await get(u.toString());
    if (r.status >= 400) throw fail(502, "That address answered with an error (" + r.status + ").");
    let img = sniffImage(r.raw) ? r.raw : null;
    if (!img) {
      const html = r.text, found = [];
      const tags = html.match(/<(?:link|meta)\b[^>]*>/gi) || [];
      for (const t of tags) {
        const attr = (n) => { const m = t.match(new RegExp("\\b" + n + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i")); return m ? (m[1] || m[2] || m[3] || "") : ""; };
        const rel = attr("rel").toLowerCase(), prop = (attr("property") || attr("name")).toLowerCase(), ref = attr("href") || attr("content");
        if (!ref) continue;
        if (/apple-touch-icon/.test(rel)) found.push({ p: kind === "icon" ? 0 : 3, ref });
        else if (/\bicon\b/.test(rel) && !/\.ico(\?|$)/i.test(ref) && !/\.svg(\?|$)/i.test(ref)) found.push({ p: kind === "icon" ? 1 : 4, ref });
        else if (prop === "og:image" || prop === "twitter:image") found.push({ p: kind === "logo" ? 0 : 5, ref });
      }
      found.sort((x, y) => x.p - y.p);
      for (const f of found) {
        let next; try { next = new URL(f.ref, u).toString(); } catch { continue; }
        try { const rr = await getJson(next, { timeoutMs: 8000, maxBytes: 2 * 1024 * 1024 }); if (rr.status < 400 && sniffImage(rr.raw)) { img = rr.raw; break; } } catch { /* try the next one */ }
      }
    }
    if (!img) throw fail(422, "No usable picture was found there. Use the address of a PNG, JPEG or WebP picture (SVG and .ico files aren't supported).");
    return img;
  }

  async function setPicture(kind, buf) {
    const mime = sniffImage(buf);
    if (!mime) throw fail(415, "Use a PNG, JPEG or WebP picture. SVG and .ico files aren't supported.");
    const cfg = await load(), meta = { mime, v: Date.now() };
    if (kind === "logo") { if (buf.length > LOGO_MAX) throw fail(413, "The logo is larger than 1 MB."); }
    else {
      if (buf.length > ICON_MAX) throw fail(413, "The icon is larger than 1 MB.");
      const sz = mime === "image/png" ? pngSize(buf) : null;
      if (!sz) throw fail(422, "The icon must be a PNG picture.");
      if (sz.w !== sz.h || sz.w < 192) throw fail(422, `The icon must be square and at least 192 × 192 pixels (this one is ${sz.w} × ${sz.h}).`);
      meta.w = sz.w; meta.h = sz.h;
    }
    await putS("brand_" + kind, buf.toString("base64"));
    cfg[kind] = meta; await save(cfg);
    return cfg;
  }

  async function publicRoute(req, res, p, M) {
    if (M !== "GET" && M !== "HEAD") return false;
    if (p === "/theme.css") {
      const cfg = await load();
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-cache", ...SEC }); res.end(cssFor(cfg)); return true;
    }
    if (p === "/api/brand") { send(res, 200, pub(await load())); return true; }
    if (p === "/brand/logo" || p === "/brand/icon") {
      const kind = p.slice(7), cfg = await load(), b = cfg[kind] && await blob(kind);
      if (!b) { send(res, 404, "Not found"); return true; }
      binary(res, cfg[kind].mime, b); return true;
    }
    if (p === "/icon-192.png" || p === "/icon-512.png" || p === "/apple-touch-icon.png") {
      const cfg = await load(), b = cfg.icon && await blob("icon");
      if (!b) return false;                       // no custom icon: the built-in file is served
      binary(res, cfg.icon.mime, b); return true;
    }
    if (p === "/manifest.webmanifest") {
      const cfg = await load();
      if (!cfg.icon && cfg.name === DEF.name && cfg.light.acc === DEF.light.acc && cfg.light.bg === DEF.light.bg) return false;
      const sz = cfg.icon ? `${cfg.icon.w}x${cfg.icon.h}` : "192x192";
      const m = {
        name: cfg.name, short_name: cfg.name.slice(0, 12), description: "Recipe, menu and food cost calculator", start_url: "/", display: "standalone",
        background_color: cfg.light.bg, theme_color: cfg.light.acc,
        icons: cfg.icon ? [{ src: "/brand/icon?v=" + cfg.icon.v, sizes: sz, type: "image/png", purpose: "any" }]
          : [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }],
      };
      res.writeHead(200, { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache", ...SEC }); res.end(JSON.stringify(m)); return true;
    }
    return false;
  }

  async function adminRoute(req, res, p, M, me) {
    if (p !== "/api/brand" && !p.startsWith("/api/brand/")) return false;
    if (me.role !== "admin") throw fail(403, "Only admins can change the appearance.");
    if (p === "/api/brand" && M === "PUT") {
      const b = await readJson(req), cfg = await load();
      if (b.name !== undefined) cfg.name = cleanName(b.name);
      if (b.showName !== undefined) cfg.showName = !!b.showName;
      if (b.light) cfg.light = cleanColors(b.light, cfg.light);
      if (b.dark) cfg.dark = cleanColors(b.dark, cfg.dark);
      await save(cfg); send(res, 200, pub(cfg)); return true;
    }
    if (p === "/api/brand/reset" && M === "POST") {
      const cfg = await load();
      await save({ name: DEF.name, showName: true, light: DEF.light, dark: DEF.dark, logo: cfg.logo, icon: cfg.icon });
      send(res, 200, pub(await load())); return true;
    }
    const m = p.match(/^\/api\/brand\/(logo|icon)(\/fetch)?$/);
    if (!m) throw fail(404, "not found");
    const kind = m[1];
    if (m[2]) {
      if (M !== "POST") throw fail(405, "method not allowed");
      const b = await readJson(req);
      send(res, 200, pub(await setPicture(kind, await fetchPicture(kind, b.url)))); return true;
    }
    if (M === "PUT") { send(res, 200, pub(await setPicture(kind, await readRaw(req, ICON_MAX + 1024)))); return true; }
    if (M === "DELETE") { const cfg = await load(); cfg[kind] = null; await save(cfg); await delS("brand_" + kind); send(res, 200, pub(cfg)); return true; }
    throw fail(405, "method not allowed");
  }

  return { publicRoute, adminRoute, load, cssFor };
}

module.exports = { createBrand, cssFor, onAcc, DEF, KEYS, pngSize };
