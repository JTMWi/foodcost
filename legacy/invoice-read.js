"use strict";
/*
 * Invoice and delivery-note readers. Everything here turns a file into the same plain "lines":
 *   { raw, description, sku, qty, qtyUnit, unitPrice, total }
 * Readers (chosen per import):
 *   builtin   CSV, XLSX and PDFs that contain text. No other software, nothing leaves the server.
 *   tesseract photos and scanned PDFs (the pictures inside the PDF). tesseract.js is installed on demand into <data dir>/ocr
 *             (npm, with the English and Dutch language data), only after an admin switches it on or FOODCOST_OCR=tesseract is set.
 *   ai        photos and PDFs sent to Anthropic or OpenAI with the admin's own API key.
 */
const fs = require("fs"), path = require("path"), https = require("https"), zlib = require("zlib"), { spawn } = require("child_process");
const zip = require("./zipfile");
const { parseSize } = require("./barcode");
const { UNITS } = require("./importer");

const fold = (s) => String(s == null ? "" : s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const clean = (s, max = 300) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const r4 = (n) => Math.round(n * 10000) / 10000;

/* ================= numbers ================= */
/* "1.234,56", "1,234.56", "12,50", "€ 12.50", "12.50-" -> number, or null */
function money(tok) {
  let t = String(tok == null ? "" : tok).replace(/[€$£\s]|EUR|USD|GBP/gi, "");
  let neg = false; if (/^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t)) neg = true;
  t = t.replace(/[()\-]/g, "");
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const lc = t.lastIndexOf(","), ld = t.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) { if (lc > ld) t = t.replace(/\./g, "").replace(",", "."); else t = t.replace(/,/g, ""); }
  else if (lc >= 0) { t = (t.match(/,/g) || []).length > 1 ? t.replace(/,/g, "") : t.replace(",", "."); }
  else if (ld >= 0) { const parts = t.split("."); if (parts.length > 2 || (parts.length === 2 && /^\d{3}$/.test(parts[1]) && /^[1-9]\d{0,2}$/.test(parts[0]))) t = t.replace(/\./g, ""); }
  const n = Number(t); return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/* ================= units on invoices ================= */
const PACK_WORDS = new Set(["pc", "pcs", "st", "stuk", "stuks", "piece", "pieces", "ea", "each", "ct", "x", "box", "boxes", "doos", "dozen", "case", "cases", "krat", "kratten", "tray", "pak", "pakken", "pack", "packs", "bag", "bags", "zak", "zakken", "fles", "flessen", "bottle", "bottles", "blik", "blikken", "can", "cans", "tub", "bak", "emmer", "pot", "jar", "bunch", "bos", "unit", "units", "eenheid"]);
const WV = new Set(["g", "kg", "ml", "l", "oz", "lb", "gal", "pt", "qt", "tsp", "tbsp", "cup"]);
function qtyUnit(word) {
  const w = fold(word).replace(/\.$/, "");
  if (UNITS[w] && WV.has(UNITS[w][0]) && UNITS[w][1] === 1) return UNITS[w][0];
  if (PACK_WORDS.has(w)) return "each";
  return null;
}

/* ================= text lines (PDF text, OCR text) ================= */
const SKIP_LINE = /\b(sub ?total|subtotal|totaal|total|vat|btw|tax|amount due|te betalen|balance|iban|bic|invoice|factuur|bon\b|delivery note|pakbon|leverbon|page|pagina|date|datum|due|vervaldatum|customer|klant|tel\b|phone|www\.|@|kvk|account|discount|korting|shipping|verzending|freight|rounding|afronding)\b/i;
const UNIT_TAIL = /^(kg|g|gr|l|lt|ltr|ml|cl|pc|pcs|st|stuk|stuks|ea|each|doos|box|case|krat|tray|pak|zak|fles|blik|bag|bottle|can|x)$/i;
/* a numeric token that is not glued to letters (so "250g" and "6x400g" stay in the description) */
const numTok = (t) => /^[€$£]?-?\(?\d[\d.,]*\)?-?[€$£]?$/.test(t) && money(t) != null;
function parseTextLine(line) {
  let t = clean(line, 400).replace(/\|/g, " ");
  if (!t || t.length < 4) return null;
  const toks = t.split(" ");
  const tail = [];
  let i = toks.length;
  while (i > 0) {
    const k = toks[i - 1];
    if (numTok(k) || /^[€$£]$|^EUR$/i.test(k) || /^\d{1,2}([.,]\d+)?%$/.test(k) || (UNIT_TAIL.test(k) && tail.length) || k === "@" || k === "/") { tail.unshift(k); i--; } else break;
  }
  let head = toks.slice(0, i);
  if (!tail.some(numTok) || !head.length) return null;
  /* numbers in order (with the unit word that follows a quantity) */
  const nums = [];
  for (let j = 0; j < tail.length; j++) {
    const k = tail[j];
    if (/%$/.test(k)) continue;
    if (numTok(k)) nums.push({ v: money(k), unit: null, idx: i + j });
    else if (UNIT_TAIL.test(k) && nums.length && !nums[nums.length - 1].unit && nums[nums.length - 1].idx === i + j - 1) nums[nums.length - 1].unit = qtyUnit(k);
  }
  if (!nums.length) return null;
  const near = (x, y) => Math.abs(x - y) <= Math.max(0.02, Math.abs(y) * 0.012);
  let q = null, u = null, tot = null, unit = null, first = null;
  outer: for (let c = nums.length - 1; c >= 2; c--) for (let b = c - 1; b >= 1; b--) for (let a = b - 1; a >= 0; a--) {
    if (nums[a].v > 0 && nums[b].v > 0 && near(nums[a].v * nums[b].v, nums[c].v)) { q = nums[a].v; u = nums[b].v; tot = nums[c].v; unit = nums[a].unit; first = nums[a]; break outer; }
  }
  if (!first && nums.length >= 2) {
    const x = nums[nums.length - 2], y = nums[nums.length - 1];
    if (x.v > 0 && y.v > 0 && near(x.v, y.v)) { q = 1; u = x.v; tot = y.v; }
    else if (x.v > 0 && y.v > 0 && Number.isInteger(x.v) && x.v <= 10000) { q = x.v; tot = y.v; u = r4(y.v / x.v); unit = x.unit; }
    else { u = x.v; tot = y.v; }
    first = x;
  }
  if (!first) { first = nums[0]; u = nums[0].v; q = 1; unit = nums[0].unit; }
  head = toks.slice(0, first.idx);
  if (!head.length) return null;
  if (u == null && tot != null && q) u = r4(tot / q);
  if (!(u > 0)) return null;
  /* description and article number */
  let desc = clean(head.join(" ")).replace(/^[\s.\-:;*•|]+|[\s.\-:;*•|,]+$/g, "");
  desc = desc.replace(/^\d{1,3}\s{2,}/, "");
  let sku = "";
  const parts = desc.split(" ");
  if (parts.length > 1 && /^[A-Za-z0-9][A-Za-z0-9\-_./]{2,}$/.test(parts[0]) && /\d/.test(parts[0]) && !/^\d+([.,]\d+)?(g|kg|ml|l|cl|pcs?|x)$/i.test(parts[0])) { sku = parts.shift(); desc = parts.join(" "); }
  if (desc.length < 3 || !/[a-zA-Z]{2}/.test(desc) || SKIP_LINE.test(desc) || /^(subtotal|totaal|total|btw|vat|tax)/i.test(desc.replace(/\s/g, ""))) return null;
  return { raw: clean(line, 300), description: desc, sku, qty: q, qtyUnit: unit, unitPrice: u, total: tot };
}
function linesFromText(lines) { return lines.map(parseTextLine).filter(Boolean); }

/* ================= tables (CSV, XLSX) ================= */
function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/).slice(0, 10).join("\n");
  const delim = [";", "\t", ",", "|"].map((d) => [d, first.split(d).length - 1]).sort((a, b) => b[1] - a[1])[0];
  const D = delim[1] ? delim[0] : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === D) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell); if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}
const xmlDecode = (s) => String(s).replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => { if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; } return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()]; });
const colIndex = (ref) => { let n = 0; for (const ch of /^[A-Z]+/i.exec(ref)[0].toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
function parseXlsx(buf) {
  const files = new Map(zip.read(buf).map((e) => [e.name, e.data]));
  const txt = (n) => (files.has(n) ? files.get(n).toString("utf8") : "");
  const shared = []; for (const si of txt("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(xmlDecode([...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")));
  let sheet = "xl/worksheets/sheet1.xml";
  const wb = txt("xl/workbook.xml"), rels = txt("xl/_rels/workbook.xml.rels");
  const s1 = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb);
  if (s1) { const t = new RegExp('<Relationship\\b[^>]*Id="' + s1[1] + '"[^>]*>').exec(rels); const tg = t && /Target="([^"]+)"/.exec(t[0]); if (tg) sheet = tg[1].startsWith("/") ? tg[1].slice(1) : "xl/" + tg[1].replace(/^\.\//, ""); }
  if (!files.has(sheet)) { const f = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0]; if (!f) throw new Error("That workbook has no sheets."); sheet = f; }
  const rows = [];
  for (const r of txt(sheet).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = c[1], ref = /\br="([A-Z]+\d+)"/i.exec(at); if (!ref) continue;
      const t = (/\bt="(\w+)"/.exec(at) || [])[1], body = c[2] || "", v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
      let val = "";
      if (t === "s") val = shared[Number(v)] || ""; else if (t === "inlineStr") val = xmlDecode([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")); else if (v != null) val = xmlDecode(v);
      row[colIndex(ref[1])] = val;
    }
    if (row.some((x) => x != null && String(x).trim())) rows.push(Array.from(row, (x) => (x == null ? "" : String(x))));
  }
  return rows;
}
const ROLE = [
  ["unitPrice", /(unit|per|each|stuk|eenheid|st\.?)\W*(price|prijs|cost)|^(price|prijs|rate|cost)$|netto\W*prijs|prijs\W*(per|\/)/],
  ["total", /total|totaal|bedrag|amount|extended|line\s*value|netto\W*bedrag/],
  ["qty", /qty|quant|aantal|hoeveelh|^nr$|^no$|^pcs$|^aant/],
  ["unit", /^(unit|uom|eenheid|eenh\.?|unit of measure|unit\/measure)$/],
  ["sku", /sku|^art(icle|ikel)?\.?$|^code$|art\W*(nr|no|num|code)|artikel\W*(nr|no|num|code)|item\W*(no|code|number|nr)|product\W*(code|nr)|^ref/],
  ["description", /desc|omschr|product|artikel|item|naam|name|benaming/],
];
function tableLines(rows) {
  let hi = -1, map = null;
  for (let r = 0; r < Math.min(rows.length, 20) && hi < 0; r++) {
    const m = {};
    rows[r].forEach((h, c) => { const t = fold(h).trim(); if (!t) return; for (const [role, re] of ROLE) if (re.test(t) && m[role] == null) { m[role] = c; break; } });
    if (m.description != null && (m.unitPrice != null || m.total != null) && Object.keys(m).length >= 3) { hi = r; map = m; }
  }
  const out = [];
  if (map) {
    for (const row of rows.slice(hi + 1)) {
      const g = (k) => (map[k] == null ? "" : String(row[map[k]] == null ? "" : row[map[k]]).trim());
      const desc = clean(g("description")); if (!desc || SKIP_LINE.test(desc) && money(g("unitPrice")) == null) continue;
      let u = money(g("unitPrice")), q = money(g("qty")), t = money(g("total"));
      if (u == null && t != null && q) u = r4(t / q);
      if (!(u > 0)) continue;
      out.push({ raw: row.join(" | ").slice(0, 300), description: desc, sku: clean(g("sku"), 60), qty: q, qtyUnit: g("unit") ? qtyUnit(g("unit")) : null, unitPrice: u, total: t });
    }
    return out;
  }
  /* no header: first text column is the description, the last numbers are quantity, unit price, total */
  for (const row of rows) {
    const cells = row.map((c) => String(c == null ? "" : c).trim());
    const di = cells.findIndex((c) => /[a-zA-Z]{3}/.test(c)); if (di < 0) continue;
    const nums = cells.slice(di + 1).map(money).filter((n) => n != null);
    if (!nums.length) continue;
    const l = parseTextLine(cells.slice(di).join("  ")); if (l) out.push(l);
  }
  return out;
}
/* header facts a person would want filled in: invoice number, date, supplier name (best effort, from the first lines of text) */
function headerFacts(text) {
  const t = String(text || "").slice(0, 3000);
  const date = (/\b(\d{4}-\d{2}-\d{2})\b/.exec(t) || [])[1] || (() => { const m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(t); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; })();
  const number = (/(?:invoice|factuur|bon|delivery note|pakbon)\s*(?:no\.?|nr\.?|number|nummer|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{2,20})/i.exec(t) || [])[1] || "";
  return { date, number };
}

/* ================= PDF (text, and the JPEG pictures of scanned pages) ================= */
function pv(s, i) {   // parse one PDF value at s[i]; -> [value, next index]
  const n = s.length;
  const ws = () => { for (;;) { while (i < n && /[\s\0]/.test(s[i])) i++; if (s[i] === "%") { while (i < n && s[i] !== "\n" && s[i] !== "\r") i++; } else break; } };
  ws();
  const c = s[i];
  if (c === "<" && s[i + 1] === "<") {
    i += 2; const o = {};
    for (;;) { ws(); if (i >= n) break; if (s[i] === ">" && s[i + 1] === ">") { i += 2; break; } if (s[i] !== "/") { i++; continue; } const [k, j] = pv(s, i); i = j; const [v, j2] = pv(s, i); i = j2; o[String(k).slice(1)] = v; }
    return [o, i];
  }
  if (c === "[") { i++; const a = []; for (;;) { ws(); if (i >= n) break; if (s[i] === "]") { i++; break; } const [v, j] = pv(s, i); i = j; a.push(v); } return [a, i]; }
  if (c === "(") {
    let depth = 1; i++; const out = [];
    while (i < n && depth) {
      const ch = s[i++];
      if (ch === "\\") { const e = s[i++]; if (/[0-7]/.test(e)) { let o = e; while (o.length < 3 && /[0-7]/.test(s[i])) o += s[i++]; out.push(parseInt(o, 8) & 255); } else out.push({ n: 10, r: 13, t: 9, b: 8, f: 12 }[e] ?? e.charCodeAt(0)); }
      else if (ch === "(") { depth++; out.push(40); } else if (ch === ")") { depth--; if (depth) out.push(41); } else out.push(ch.charCodeAt(0) & 255);
    }
    return [{ s: Buffer.from(out) }, i];
  }
  if (c === "<") { const e = s.indexOf(">", i); const h = s.slice(i + 1, e).replace(/\s/g, ""); return [{ s: Buffer.from(h.length % 2 ? h + "0" : h, "hex") }, e + 1]; }
  if (c === "/") { let j = i + 1; while (j < n && !/[\s\0()<>[\]{}/%]/.test(s[j])) j++; return [s.slice(i, j).replace(/#([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))), j]; }
  const m = /^[+-]?(\d+\.?\d*|\.\d+)/.exec(s.slice(i, i + 40));
  if (m) {
    const after = s.slice(i + m[0].length, i + m[0].length + 24), r = /^\s+(\d+)\s+R(?![A-Za-z])/.exec(after);
    if (r && /^\d+$/.test(m[0])) return [{ r: +m[0] }, i + m[0].length + r[0].length];
    return [parseFloat(m[0]), i + m[0].length];
  }
  let j = i; while (j < n && !/[\s\0()<>[\]{}/%]/.test(s[j])) j++;
  if (j === i) j = i + 1;
  const w = s.slice(i, j);
  return [w === "true" ? true : w === "false" ? false : w === "null" ? null : { op: w }, j];
}
function a85(b) {
  const t = b.toString("latin1").replace(/^\s*<~/, "").replace(/~>[\s\S]*$/, "").replace(/\s/g, ""), out = []; let g = [];
  for (const ch of t) {
    if (ch === "z" && !g.length) { out.push(0, 0, 0, 0); continue; }
    g.push(ch.charCodeAt(0) - 33);
    if (g.length === 5) { let v = 0; for (const d of g) v = v * 85 + d; out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); g = []; }
  }
  if (g.length > 1) { const k = g.length; while (g.length < 5) g.push(84); let v = 0; for (const d of g) v = v * 85 + d; const by = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; out.push(...by.slice(0, k - 1)); }
  return Buffer.from(out);
}
function parsePdf(buf) {
  const s = buf.toString("latin1"), objs = new Map();
  const inflate = (b) => { try { return zlib.inflateSync(b); } catch { try { return zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return null; } } };
  const re = /(\d+)\s+(\d+)\s+obj\b/g; let m;
  while ((m = re.exec(s))) {
    let val, j; try { [val, j] = pv(s, m.index + m[0].length); } catch { continue; }
    const o = { val, raw: null };
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const st = /^\s*stream\r?\n?/.exec(s.slice(j, j + 12));
      if (st) { const a = j + st[0].length, e = s.indexOf("endstream", a); if (e > 0) { o.raw = buf.subarray(a, e).subarray(0, e - a); re.lastIndex = e; if (o.raw.length && o.raw[o.raw.length - 1] === 10) o.raw = o.raw.subarray(0, -1); if (o.raw.length && o.raw[o.raw.length - 1] === 13) o.raw = o.raw.subarray(0, -1); } }
    }
    objs.set(+m[1], o);
  }
  const get = (v) => { for (let k = 0; v && typeof v === "object" && v.r != null && k < 8; k++) { const o = objs.get(v.r); v = o ? o.val : null; } return v; };
  const filters = (d) => { const f = get(d.Filter); return (Array.isArray(f) ? f.map(get) : f ? [f] : []).map(String); };
  const decoded = (o) => {
    if (!o || !o.raw) return null;
    if (o.dec !== undefined) return o.dec;
    let b = o.raw; const fl = filters(o.val);
    for (const f of fl) { if (/Flate/.test(f)) { b = inflate(b); if (!b) break; } else if (/ASCII85/.test(f)) b = a85(b); else if (/ASCIIHex/.test(f)) b = Buffer.from(b.toString("latin1").replace(/[^0-9a-fA-F]/g, ""), "hex"); else if (!/DCT/.test(f)) { b = null; break; } }
    return (o.dec = b);
  };
  for (const [, o] of [...objs]) if (o.val && o.val.Type === "/ObjStm") {
    const d = decoded(o); if (!d) continue; const t = d.toString("latin1"), N = get(o.val.N), F = get(o.val.First), head = t.slice(0, F).trim().split(/\s+/).map(Number);
    for (let k = 0; k < N; k++) { try { const [val] = pv(t, F + head[k * 2 + 1]); if (!objs.has(head[k * 2])) objs.set(head[k * 2], { val, raw: null }); } catch { /* skip */ } }
  }
  /* pages in order */
  const pages = []; const seen = new Set();
  const walk = (node, inherit) => {
    node = get(node); if (!node || typeof node !== "object" || seen.has(node)) return; seen.add(node);
    const res = node.Resources != null ? node.Resources : inherit;
    if (node.Type === "/Pages" || node.Kids) (get(node.Kids) || []).forEach((k) => walk(k, res));
    else if (node.Type === "/Page") pages.push({ page: node, res });
  };
  const cat = [...objs.values()].find((o) => o.val && o.val.Type === "/Catalog");
  if (cat) walk(cat.val.Pages, null);
  if (!pages.length) for (const o of objs.values()) if (o.val && o.val.Type === "/Page") pages.push({ page: o.val, res: o.val.Resources });
  const cmaps = new Map();
  const fontOf = (fd) => {
    fd = get(fd); if (!fd) return null;
    if (cmaps.has(fd)) return cmaps.get(fd);
    const f = { type0: fd.Subtype === "/Type0", map: null };
    if (fd.ToUnicode) { const d = decoded(objs.get(fd.ToUnicode.r)); if (d) f.map = parseCMap(d.toString("latin1")); }
    cmaps.set(fd, f); return f;
  };
  const textLines = [], images = [];
  for (const { page, res } of pages) {
    const R = get(res) || {}, fonts = get(R.Font) || {}, xo = get(R.XObject) || {};
    const F = {}; for (const [k, v] of Object.entries(fonts)) F["/" + k] = fontOf(v);
    const cs = get(page.Contents); const refs = Array.isArray(cs) ? cs : cs ? [page.Contents] : [];
    let content = ""; for (const r of refs) { const d = decoded(objs.get(r.r)); if (d) content += d.toString("latin1") + "\n"; }
    try { textLines.push(...pageText(content, F)); } catch { /* unreadable page */ }
    for (const v of Object.values(xo)) {
      const o = v && v.r != null ? objs.get(v.r) : null; if (!o || !o.val || o.val.Subtype !== "/Image") continue;
      const fl = filters(o.val); if (!fl.some((f) => /DCT/.test(f))) continue;
      if (get(o.val.Width) < 300 || get(o.val.Height) < 300) continue;
      const d = decoded(o); if (d && d[0] === 0xff && d[1] === 0xd8) images.push(d);
    }
    textLines.push("\f");
  }
  return { lines: textLines.filter((l) => l !== "\f"), images };
}
function parseCMap(t) {
  const m = new Map(), uni = (h) => { let o = ""; if (h.length <= 2) return String.fromCharCode(parseInt(h, 16)); for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return o; };
  for (const b of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const x of b[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) m.set(parseInt(x[1], 16), uni(x[2]));
  for (const b of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const x of b[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
    const lo = parseInt(x[1], 16), hi = parseInt(x[2], 16);
    if (hi - lo > 65535) continue;
    if (x[3]) { const base = uni(x[3]); for (let c = lo; c <= hi; c++) m.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - lo)); }
    else { const arr = [...x[4].matchAll(/<([0-9a-fA-F]+)>/g)].map((y) => uni(y[1])); for (let c = lo; c <= hi && c - lo < arr.length; c++) m.set(c, arr[c - lo]); }
  }
  return m;
}
function pageText(content, F) {
  const pieces = []; let stack = [], ctm = [1, 0, 0, 1, 0, 0]; const saved = [];
  let font = null, fs = 10, x = 0, y = 0, lx = 0, ly = 0, lead = 0, cur = null;
  const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  const start = () => { const px = x * ctm[0] + y * ctm[2] + ctm[4], py = x * ctm[1] + y * ctm[3] + ctm[5]; cur = { x: px, y: py, fs: Math.abs(fs * (ctm[3] || 1)) || 10, text: "" }; pieces.push(cur); };
  const show = (b) => {
    if (!cur) start();
    if (!font) { cur.text += b.toString("latin1"); return; }
    if (font.type0) { if (!font.map) return; for (let i = 0; i + 1 < b.length; i += 2) cur.text += font.map.get((b[i] << 8) | b[i + 1]) || ""; }
    else for (const c of b) cur.text += font.map && font.map.has(c) ? font.map.get(c) : String.fromCharCode(c);
  };
  let i = 0; const n = content.length;
  while (i < n) {
    let v, j; try { [v, j] = pv(content, i); } catch { break; } if (j <= i) break; i = j;
    if (v && typeof v === "object" && v.op !== undefined) {
      const op = v.op, a = stack; stack = [];
      switch (op) {
        case "q": saved.push(ctm.slice()); break;
        case "Q": if (saved.length) ctm = saved.pop(); break;
        case "cm": if (a.length >= 6) ctm = mul(a.slice(-6), ctm); break;
        case "BT": x = y = lx = ly = 0; cur = null; break;
        case "Tf": font = F[a[0]] || null; fs = Number(a[1]) || fs; cur = null; break;
        case "TL": lead = Number(a[0]) || 0; break;
        case "Tm": if (a.length >= 6) { x = lx = a[4]; y = ly = a[5]; if (Math.abs(a[3]) > 0) fs = fs; start(); } break;
        case "Td": lx += Number(a[0]) || 0; ly += Number(a[1]) || 0; x = lx; y = ly; start(); break;
        case "TD": lead = -(Number(a[1]) || 0); lx += Number(a[0]) || 0; ly += Number(a[1]) || 0; x = lx; y = ly; start(); break;
        case "T*": ly -= lead; x = lx; y = ly; start(); break;
        case "Tj": if (a[0] && a[0].s) show(a[0].s); break;
        case "'": ly -= lead; x = lx; y = ly; start(); if (a[0] && a[0].s) show(a[0].s); break;
        case '"': ly -= lead; x = lx; y = ly; start(); if (a[2] && a[2].s) show(a[2].s); break;
        case "TJ": if (Array.isArray(a[0])) for (const e of a[0]) { if (e && e.s) show(e.s); else if (typeof e === "number" && e < -300 && cur) cur.text += " "; } break;
        case "BI": { const e = content.indexOf("EI", i); i = e < 0 ? n : e + 2; break; }
        default: break;
      }
    } else stack.push(v);
  }
  /* pieces -> lines: same height = same line, left to right; a gap means a new column */
  const ps = pieces.filter((p) => p.text.trim()).sort((p, q) => q.y - p.y || p.x - q.x), lines = [];
  for (const p of ps) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(L.y - p.y) <= Math.max(2, p.fs * 0.45)) L.p.push(p); else lines.push({ y: p.y, p: [p] });
  }
  return lines.map((L) => {
    L.p.sort((p, q) => p.x - q.x); let out = "", end = null;
    let prev = null;
    for (const p of L.p) { const t = p.text.replace(/\s+$/, ""); if (end != null) out += prev.length === 1 && p.x - end < p.fs * 0.9 ? "" : p.x - end < p.fs * 0.35 ? " " : "  "; prev = t; out += t.replace(/^\s+/, end == null ? "" : ""); end = p.x + t.length * p.fs * 0.5; }
    return out;
  });
}

/* ================= sniffing ================= */
function sniff(buf) {
  if (buf.length > 4 && buf.subarray(0, 4).toString("latin1") === "%PDF") return { kind: "pdf", mime: "application/pdf" };
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) { try { if (zip.read(buf).some((e) => e.name === "xl/workbook.xml")) return { kind: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }; } catch { /* not a workbook */ } return null; }
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: "image", mime: "image/jpeg" };
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: "image", mime: "image/png" };
  if (buf.length > 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return { kind: "image", mime: "image/webp" };
  const head = buf.subarray(0, 4000).toString("latin1");
  if (!/[\0-\x08\x0e-\x1f]/.test(head) && /[,;\t|]/.test(head)) return { kind: "csv", mime: "text/csv" };
  return null;
}
function csvText(buf) { let t = buf.toString("utf8"); if (t.includes("�")) { try { t = new TextDecoder("windows-1252").decode(buf); } catch { /* keep */ } } return t; }

/* ================= Tesseract (installed on demand) ================= */
function ocrManager({ dir, log = () => {} }) {
  const st = { installing: false, error: "" };
  const main = path.join(dir, "node_modules", "tesseract.js", "package.json"), langs = path.join(dir, "lang");
  const installed = () => fs.existsSync(main) && fs.existsSync(path.join(langs, "eng.traineddata.gz"));
  let worker = null, idle = null;
  const run = (cmd, args, cwd) => new Promise((resolve, reject) => { const p = spawn(cmd, args, { cwd, env: process.env }); let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; }); p.on("error", reject); p.on("close", (c) => (c === 0 ? resolve(out) : reject(new Error(out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "npm failed (" + c + ")")))); });
  async function install() {
    if (installed() || st.installing) return;
    st.installing = true; st.error = "";
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(path.join(dir, "package.json"))) fs.writeFileSync(path.join(dir, "package.json"), '{"name":"foodcost-ocr","private":true}');
      await run("npm", ["install", "--no-audit", "--no-fund", "--omit=dev", "tesseract.js", "@tesseract.js-data/eng", "@tesseract.js-data/nld"], dir);
      fs.mkdirSync(langs, { recursive: true });
      for (const l of ["eng", "nld"]) { const d = path.join(dir, "node_modules", "@tesseract.js-data", l, "4.0.0_best_int", l + ".traineddata.gz"); if (fs.existsSync(d)) fs.copyFileSync(d, path.join(langs, l + ".traineddata.gz")); }
      if (!installed()) throw new Error("The language data was not found after installing.");
      log("tesseract installed in " + dir);
    } catch (e) { st.error = String(e.message || e).slice(0, 300); log("tesseract install failed: " + st.error); }
    finally { st.installing = false; }
  }
  function remove() { stop(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* nothing to remove */ } st.error = ""; }
  async function stop() { clearTimeout(idle); if (worker) { const w = worker; worker = null; try { await w.terminate(); } catch { /* gone */ } } }
  async function recognize(img) {
    if (!installed()) throw new Error("Tesseract isn't installed. An admin can switch it on in the invoice reader settings.");
    if (!worker) {
      const { createWorker } = require(path.join(dir, "node_modules", "tesseract.js"));
      worker = await createWorker(["eng", "nld"], 1, { langPath: langs, gzip: true, cachePath: path.join(dir, "cache"), logger: () => {} });
    }
    clearTimeout(idle); idle = setTimeout(stop, 60000); idle.unref && idle.unref();
    const r = await worker.recognize(img);
    clearTimeout(idle); idle = setTimeout(stop, 60000); idle.unref && idle.unref();
    return String((r && r.data && r.data.text) || "");
  }
  return { status: () => ({ installed: installed(), installing: st.installing, error: st.error }), install, remove, recognize, stop };
}

/* ================= AI reader (Anthropic or OpenAI, the admin's own key) ================= */
const PROMPT = 'This is a supplier invoice or delivery note for a restaurant kitchen. Return ONLY JSON, no commentary: {"vendor":"supplier name or empty","date":"YYYY-MM-DD or empty","number":"invoice number or empty","lines":[{"sku":"article number or empty","description":"product as printed","quantity":number or null,"unit":"unit the quantity is counted in (kg, g, l, ml, each, box...) or empty","unitPrice":price per unit as printed (excluding VAT when both are shown),"total":line total or null}]}. Include only product lines, not totals, VAT, discounts, shipping or addresses. Use plain numbers with a dot as decimal separator.';
const AI = {
  anthropic: { host: "api.anthropic.com", path: "/v1/messages", model: "claude-sonnet-5-5", pdf: true, name: "Anthropic (Claude)" },
  openai: { host: "api.openai.com", path: "/v1/chat/completions", model: "gpt-4o", pdf: false, name: "OpenAI" },
};
function postJson(host, p, headers, body, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    /* INVOICE_AI_BASE points both providers at a stand-in server (tests only) */
    const base = process.env.INVOICE_AI_BASE ? new URL(process.env.INVOICE_AI_BASE) : null, lib = base && base.protocol === "http:" ? require("http") : https;
    const req = lib.request({ host: base ? base.hostname : host, ...(base && base.port ? { port: base.port } : {}), path: p, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": data.length, ...headers }, timeout: timeoutMs }, (res) => {
      const ch = []; let size = 0;
      res.on("data", (c) => { size += c.length; if (size > 8 * 1024 * 1024) req.destroy(new Error("The answer was too large.")); else ch.push(c); });
      res.on("end", () => { const t = Buffer.concat(ch).toString("utf8"); let json = null; try { json = JSON.parse(t); } catch { /* not json */ } resolve({ status: res.statusCode, json, text: t }); });
    });
    req.on("timeout", () => req.destroy(new Error("The AI service took too long to answer.")));
    req.on("error", reject); req.end(data);
  });
}
async function aiRead({ provider, key, model }, buf, sn) {
  const P = AI[provider]; if (!P) throw new Error("Choose an AI provider in the invoice reader settings.");
  if (!key) throw new Error("No API key is saved for " + P.name + ".");
  const b64 = buf.toString("base64"); let r;
  if (provider === "anthropic") {
    const block = sn.kind === "pdf" ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } } : { type: "image", source: { type: "base64", media_type: sn.mime, data: b64 } };
    r = await postJson(P.host, P.path, { "x-api-key": key, "anthropic-version": "2023-06-01" }, { model: model || P.model, max_tokens: 8000, messages: [{ role: "user", content: [block, { type: "text", text: PROMPT }] }] });
  } else {
    if (sn.kind === "pdf") throw new Error("OpenAI can only read pictures here. Use a photo of the invoice, or choose Anthropic for PDFs.");
    r = await postJson(P.host, P.path, { Authorization: "Bearer " + key }, { model: model || P.model, max_tokens: 8000, messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url: `data:${sn.mime};base64,${b64}` } }] }] });
  }
  if (r.status === 401 || r.status === 403) throw new Error(P.name + " refused the API key.");
  if (r.status !== 200 || !r.json) throw new Error(P.name + " answered HTTP " + r.status + ": " + clean((r.json && (r.json.error && (r.json.error.message || r.json.error))) || r.text, 200));
  const txt = provider === "anthropic" ? (r.json.content || []).map((c) => c.text || "").join("") : (((r.json.choices || [])[0] || {}).message || {}).content || "";
  const m = /\{[\s\S]*\}/.exec(txt); let j; try { j = JSON.parse(m ? m[0] : txt); } catch { throw new Error("The AI service didn't return readable data. Try again or use another reader."); }
  const num = (v) => (v == null || v === "" ? null : typeof v === "number" ? v : money(String(v)));
  const lines = (Array.isArray(j.lines) ? j.lines : []).map((l) => ({ raw: clean(JSON.stringify(l), 300), description: clean(l.description, 200), sku: clean(l.sku, 60), qty: num(l.quantity), qtyUnit: l.unit ? qtyUnit(String(l.unit)) : null, unitPrice: num(l.unitPrice), total: num(l.total) }))
    .map((l) => (l.unitPrice == null && l.total != null && l.qty ? { ...l, unitPrice: r4(l.total / l.qty) } : l)).filter((l) => l.description && l.unitPrice > 0);
  return { lines, vendor: clean(j.vendor, 80), date: /^\d{4}-\d{2}-\d{2}$/.test(String(j.date || "")) ? j.date : "", number: clean(j.number, 40) };
}

/* ================= one entry point ================= */
async function readInvoice({ buf, reader, ocr, ai }) {
  const sn = sniff(buf);
  if (!sn) throw new Error("That file type isn't supported. Use a PDF, a photo (JPG, PNG, WebP), a CSV file or an Excel (.xlsx) file.");
  const out = { kind: sn.kind, mime: sn.mime, lines: [], vendor: "", date: "", number: "", used: "builtin", warnings: [] };
  const facts = (txt) => { const f = headerFacts(txt); out.date = out.date || f.date; out.number = out.number || f.number; };
  if (sn.kind === "csv") { const t = csvText(buf); out.lines = tableLines(parseCsv(t)); facts(t); return out; }
  if (sn.kind === "xlsx") { const rows = parseXlsx(buf); out.lines = tableLines(rows); facts(rows.slice(0, 15).map((r) => r.join(" ")).join("\n")); return out; }
  if (reader === "ai") { const r = await aiRead(ai, buf, sn); Object.assign(out, { lines: r.lines, vendor: r.vendor, date: r.date, number: r.number, used: "ai" }); return out; }
  if (sn.kind === "pdf") {
    const p = parsePdf(buf), txt = p.lines.join("\n");
    if (reader !== "tesseract" || /[A-Za-z]{3,}[\s\S]*\d/.test(txt) && txt.replace(/\s/g, "").length > 80) {
      out.lines = linesFromText(p.lines); facts(txt);
      if (!out.lines.length && txt.replace(/\s/g, "").length < 40) out.warnings.push("This PDF has no readable text, so it looks like a scan. Choose Tesseract or the AI reader.");
      else if (!out.lines.length) out.warnings.push("No invoice lines were recognised in the text of this PDF. Try the AI reader, or import a CSV or Excel file from the supplier.");
      return out;
    }
    if (!p.images.length) { out.warnings.push("No pictures that can be read were found in this PDF. Try the AI reader, or save the pages as photos."); return out; }
    let all = []; for (const im of p.images.slice(0, 6)) all.push(await ocr.recognize(im));
    const t = all.join("\n"); out.lines = linesFromText(t.split(/\r?\n/)); facts(t); out.used = "tesseract";
    if (!out.lines.length) out.warnings.push("Tesseract found no invoice lines. A clearer, straight photo or the AI reader may do better.");
    return out;
  }
  if (reader === "tesseract") { const t = await ocr.recognize(buf); out.lines = linesFromText(t.split(/\r?\n/)); facts(t); out.used = "tesseract"; if (!out.lines.length) out.warnings.push("Tesseract found no invoice lines. A clearer, straight photo or the AI reader may do better."); return out; }
  throw new Error("The built-in reader can't read pictures. Choose Tesseract or the AI reader.");
}

/* the price per pack for an invoice line: from a pack size in the description, from a weight/volume quantity unit, or (assumed) the pack the price list already has */
function packFor(line, existing) {
  const d = parseSize(line.description);
  const qu = line.qtyUnit && line.qtyUnit !== "each" ? line.qtyUnit : null;
  if (qu) return { price: line.unitPrice, pq: 1, pu: qu, from: "quantity unit" };
  if (d) return { price: line.unitPrice, pq: d.value, pu: d.unit, from: "description" };
  if (existing && Number(existing.pq) > 0 && existing.pu) return { price: line.unitPrice, pq: Number(existing.pq), pu: existing.pu, from: "assumed", assumed: true };
  return { price: line.unitPrice, pq: 1, pu: "each", from: "assumed", assumed: true };
}

module.exports = { money, parseCsv, parseXlsx, tableLines, parseTextLine, linesFromText, parsePdf, sniff, ocrManager, aiRead, AI, readInvoice, packFor, qtyUnit, headerFacts };
