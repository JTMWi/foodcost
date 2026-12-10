import { inflateSync, constants as zc } from "node:zlib";
import { parseSize } from "./barcode.ts";
import { UNIT_WORDS } from "./lines.ts";
import { fold } from "./text.ts";
import { readZip } from "./zip.ts";

/**
 * Invoice and delivery-note readers. Every reader turns a file into the same
 * plain lines: { raw, description, sku, qty, qtyUnit, unitPrice, total }, with
 * money in euros as printed (the caller turns it into cents).
 *   builtin    CSV, Excel (.xlsx) and PDFs that contain text; nothing leaves the server
 *   tesseract  photos and scanned PDFs, read on this server (see ocr.ts)
 *   ai         photos and PDFs sent to Anthropic or OpenAI with the company's own key (see invoice-ai.ts)
 * Ported from legacy/invoice-read.js and checked against recorded results in test/invoice-read.test.ts.
 */
export interface InvoiceLine {
  raw: string;
  description: string;
  sku: string;
  qty: number | null;
  /** kg, g, l, ml, ... or "each" for packs and pieces; null when not printed. */
  qtyUnit: string | null;
  unitPrice: number;
  total: number | null;
}

const clean = (s: unknown, max = 300) =>
  String(s == null ? "" : s)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/* ================= numbers ================= */
/** "1.234,56", "1,234.56", "12,50", "€ 12.50", "12.50-" -> number, or null. */
export function money(tok: unknown): number | null {
  let t = String(tok == null ? "" : tok).replace(/[€$£\s]|EUR|USD|GBP/gi, "");
  let neg = false;
  if (/^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t)) neg = true;
  t = t.replace(/[()-]/g, "");
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const lc = t.lastIndexOf(",");
  const ld = t.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) {
    if (lc > ld) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/,/g, "");
  } else if (lc >= 0) {
    t = (t.match(/,/g) || []).length > 1 ? t.replace(/,/g, "") : t.replace(",", ".");
  } else if (ld >= 0) {
    const parts = t.split(".");
    if (parts.length > 2 || (parts.length === 2 && /^\d{3}$/.test(parts[1]!) && /^[1-9]\d{0,2}$/.test(parts[0]!))) t = t.replace(/\./g, "");
  }
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/* ================= units on invoices ================= */
const PACK_WORDS = new Set([
  "pc",
  "pcs",
  "st",
  "stuk",
  "stuks",
  "piece",
  "pieces",
  "ea",
  "each",
  "ct",
  "x",
  "box",
  "boxes",
  "doos",
  "dozen",
  "case",
  "cases",
  "krat",
  "kratten",
  "tray",
  "pak",
  "pakken",
  "pack",
  "packs",
  "bag",
  "bags",
  "zak",
  "zakken",
  "fles",
  "flessen",
  "bottle",
  "bottles",
  "blik",
  "blikken",
  "can",
  "cans",
  "tub",
  "bak",
  "emmer",
  "pot",
  "jar",
  "bunch",
  "bos",
  "unit",
  "units",
  "eenheid",
]);
const WV = new Set(["g", "kg", "ml", "l", "oz", "lb", "gal", "pt", "qt", "tsp", "tbsp", "cup"]);
export function qtyUnit(word: unknown): string | null {
  const w = fold(word).replace(/\.$/, "");
  const u = Object.hasOwn(UNIT_WORDS, w) ? UNIT_WORDS[w] : undefined;
  if (u && WV.has(u[0]) && u[1] === 1) return u[0];
  if (PACK_WORDS.has(w)) return "each";
  return null;
}

/* ================= text lines (PDF text, OCR text) ================= */
const SKIP_LINE =
  /\b(sub ?total|subtotal|totaal|total|vat|btw|tax|amount due|te betalen|balance|iban|bic|invoice|factuur|bon\b|delivery note|pakbon|leverbon|page|pagina|date|datum|due|vervaldatum|customer|klant|tel\b|phone|www\.|@|kvk|account|discount|korting|shipping|verzending|freight|rounding|afronding)\b/i;
const UNIT_TAIL = /^(kg|g|gr|l|lt|ltr|ml|cl|pc|pcs|st|stuk|stuks|ea|each|doos|box|case|krat|tray|pak|zak|fles|blik|bag|bottle|can|x)$/i;
/* a numeric token that is not glued to letters (so "250g" and "6x400g" stay in the description) */
const numTok = (t: string) => /^[€$£]?-?\(?\d[\d.,]*\)?-?[€$£]?$/.test(t) && money(t) != null;

export function parseTextLine(line: string): InvoiceLine | null {
  const t = clean(line, 400).replace(/\|/g, " ");
  if (!t || t.length < 4) return null;
  const toks = t.split(" ");
  const tail: string[] = [];
  let i = toks.length;
  while (i > 0) {
    const k = toks[i - 1]!;
    if (
      numTok(k) ||
      /^[€$£]$|^EUR$/i.test(k) ||
      /^\d{1,2}([.,]\d+)?%$/.test(k) ||
      (UNIT_TAIL.test(k) && tail.length) ||
      k === "@" ||
      k === "/"
    ) {
      tail.unshift(k);
      i--;
    } else break;
  }
  let head = toks.slice(0, i);
  if (!tail.some(numTok) || !head.length) return null;
  /* numbers in order (with the unit word that follows a quantity) */
  const nums: { v: number; unit: string | null; idx: number }[] = [];
  for (let j = 0; j < tail.length; j++) {
    const k = tail[j]!;
    if (/%$/.test(k)) continue;
    if (numTok(k)) nums.push({ v: money(k)!, unit: null, idx: i + j });
    else if (UNIT_TAIL.test(k) && nums.length && !nums[nums.length - 1]!.unit && nums[nums.length - 1]!.idx === i + j - 1)
      nums[nums.length - 1]!.unit = qtyUnit(k);
  }
  if (!nums.length) return null;
  const near = (x: number, y: number) => Math.abs(x - y) <= Math.max(0.02, Math.abs(y) * 0.012);
  let q: number | null = null;
  let u: number | null = null;
  let tot: number | null = null;
  let unit: string | null = null;
  let first: (typeof nums)[number] | null = null;
  outer: for (let c = nums.length - 1; c >= 2; c--)
    for (let b = c - 1; b >= 1; b--)
      for (let a = b - 1; a >= 0; a--) {
        const A = nums[a]!;
        const B = nums[b]!;
        const C = nums[c]!;
        if (A.v > 0 && B.v > 0 && near(A.v * B.v, C.v)) {
          q = A.v;
          u = B.v;
          tot = C.v;
          unit = A.unit;
          first = A;
          break outer;
        }
      }
  if (!first && nums.length >= 2) {
    const x = nums[nums.length - 2]!;
    const y = nums[nums.length - 1]!;
    if (x.v > 0 && y.v > 0 && near(x.v, y.v)) {
      q = 1;
      u = x.v;
      tot = y.v;
    } else if (x.v > 0 && y.v > 0 && Number.isInteger(x.v) && x.v <= 10000) {
      q = x.v;
      tot = y.v;
      u = r4(y.v / x.v);
      unit = x.unit;
    } else {
      u = x.v;
      tot = y.v;
    }
    first = x;
  }
  if (!first) {
    first = nums[0]!;
    u = nums[0]!.v;
    q = 1;
    unit = nums[0]!.unit;
  }
  head = toks.slice(0, first.idx);
  if (!head.length) return null;
  if (u == null && tot != null && q) u = r4(tot / q);
  if (!(u != null && u > 0)) return null;
  /* description and article number */
  let desc = clean(head.join(" ")).replace(/^[\s.\-:;*•|]+|[\s.\-:;*•|,]+$/g, "");
  desc = desc.replace(/^\d{1,3}\s{2,}/, "");
  let sku = "";
  const parts = desc.split(" ");
  if (
    parts.length > 1 &&
    /^[A-Za-z0-9][A-Za-z0-9\-_./]{2,}$/.test(parts[0]!) &&
    /\d/.test(parts[0]!) &&
    !/^\d+([.,]\d+)?(g|kg|ml|l|cl|pcs?|x)$/i.test(parts[0]!)
  ) {
    sku = parts.shift()!;
    desc = parts.join(" ");
  }
  if (
    desc.length < 3 ||
    !/[a-zA-Z]{2}/.test(desc) ||
    SKIP_LINE.test(desc) ||
    /^(subtotal|totaal|total|btw|vat|tax)/i.test(desc.replace(/\s/g, ""))
  )
    return null;
  return { raw: clean(line, 300), description: desc, sku, qty: q, qtyUnit: unit, unitPrice: u, total: tot };
}
export const linesFromText = (lines: string[]) => lines.map(parseTextLine).filter((l): l is InvoiceLine => !!l);

/* ================= tables (CSV, XLSX) ================= */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const first = text.split(/\r?\n/).slice(0, 10).join("\n");
  const delim = [";", "\t", ",", "|"].map((d) => [d, first.split(d).length - 1] as const).sort((a, b) => b[1] - a[1])[0]!;
  const D = delim[1] ? delim[0] : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === D) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const xmlDecode = (s: string) =>
  String(s).replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]!;
  });
const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of /^[A-Z]+/i.exec(ref)![0].toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};
const MAX_COLUMN = 200;

export function parseXlsx(buf: Uint8Array): string[][] {
  const files = new Map(readZip(buf).map((e) => [e.name, e.data]));
  const txt = (n: string) => (files.has(n) ? files.get(n)!.toString("utf8") : "");
  const shared: string[] = [];
  for (const si of txt("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g))
    shared.push(xmlDecode([...si[1]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join("")));
  let sheet = "xl/worksheets/sheet1.xml";
  const wb = txt("xl/workbook.xml");
  const rels = txt("xl/_rels/workbook.xml.rels");
  const s1 = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb);
  if (s1) {
    const id = s1[1]!.replace(/[^\w-]/g, "");
    const t = new RegExp(`<Relationship\\b[^>]*Id="${id}"[^>]*>`).exec(rels);
    const tg = t && /Target="([^"]+)"/.exec(t[0]);
    if (tg) sheet = tg[1]!.startsWith("/") ? tg[1]!.slice(1) : `xl/${tg[1]!.replace(/^\.\//, "")}`;
  }
  if (!files.has(sheet)) {
    const f = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
    if (!f) throw new Error("That workbook has no sheets.");
    sheet = f;
  }
  const rows: string[][] = [];
  for (const r of txt(sheet).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: (string | undefined)[] = [];
    for (const c of r[1]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = c[1]!;
      const ref = /\br="([A-Z]+\d+)"/i.exec(at);
      if (!ref) continue;
      const col = colIndex(ref[1]!);
      if (col >= MAX_COLUMN) continue;
      const t = (/\bt="(\w+)"/.exec(at) || [])[1];
      const body = c[2] || "";
      const v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
      let val = "";
      if (t === "s") val = shared[Number(v)] || "";
      else if (t === "inlineStr") val = xmlDecode([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(""));
      else if (v != null) val = xmlDecode(v);
      row[col] = val;
    }
    if (row.some((x) => x != null && String(x).trim())) rows.push(Array.from(row, (x) => (x == null ? "" : String(x))));
  }
  return rows;
}

const ROLE: [string, RegExp][] = [
  ["unitPrice", /(unit|per|each|stuk|eenheid|st\.?)\W*(price|prijs|cost)|^(price|prijs|rate|cost)$|netto\W*prijs|prijs\W*(per|\/)/],
  ["total", /total|totaal|bedrag|amount|extended|line\s*value|netto\W*bedrag/],
  ["qty", /qty|quant|aantal|hoeveelh|^nr$|^no$|^pcs$|^aant/],
  ["unit", /^(unit|uom|eenheid|eenh\.?|unit of measure|unit\/measure)$/],
  [
    "sku",
    /sku|^art(icle|ikel)?\.?$|^code$|art\W*(nr|no|num|code)|artikel\W*(nr|no|num|code)|item\W*(no|code|number|nr)|product\W*(code|nr)|^ref/,
  ],
  ["description", /desc|omschr|product|artikel|item|naam|name|benaming/],
];

export function tableLines(rows: string[][]): InvoiceLine[] {
  let hi = -1;
  let map: Record<string, number> | null = null;
  for (let r = 0; r < Math.min(rows.length, 20) && hi < 0; r++) {
    const m: Record<string, number> = {};
    rows[r]!.forEach((h, c) => {
      const t = fold(h).trim();
      if (!t) return;
      for (const [role, re] of ROLE)
        if (re.test(t) && m[role] == null) {
          m[role] = c;
          break;
        }
    });
    if (m.description != null && (m.unitPrice != null || m.total != null) && Object.keys(m).length >= 3) {
      hi = r;
      map = m;
    }
  }
  const out: InvoiceLine[] = [];
  if (map) {
    const M = map;
    for (const row of rows.slice(hi + 1)) {
      const g = (k: string) => (M[k] == null ? "" : String(row[M[k]!] == null ? "" : row[M[k]!]).trim());
      const desc = clean(g("description"));
      if (!desc || (SKIP_LINE.test(desc) && money(g("unitPrice")) == null)) continue;
      let u = money(g("unitPrice"));
      const q = money(g("qty"));
      const t = money(g("total"));
      if (u == null && t != null && q) u = r4(t / q);
      if (!(u != null && u > 0)) continue;
      out.push({
        raw: row.join(" | ").slice(0, 300),
        description: desc,
        sku: clean(g("sku"), 60),
        qty: q,
        qtyUnit: g("unit") ? qtyUnit(g("unit")) : null,
        unitPrice: u,
        total: t,
      });
    }
    return out;
  }
  /* no header: first text column is the description, the last numbers are quantity, unit price, total */
  for (const row of rows) {
    const cells = row.map((c) => String(c == null ? "" : c).trim());
    const di = cells.findIndex((c) => /[a-zA-Z]{3}/.test(c));
    if (di < 0) continue;
    const nums = cells
      .slice(di + 1)
      .map(money)
      .filter((n) => n != null);
    if (!nums.length) continue;
    const l = parseTextLine(cells.slice(di).join("  "));
    if (l) out.push(l);
  }
  return out;
}

/** Facts a person would want filled in: invoice number and date (best effort, from the first lines of text). */
export function headerFacts(text: string): { date: string; number: string } {
  const t = String(text || "").slice(0, 3000);
  const date =
    (/\b(\d{4}-\d{2}-\d{2})\b/.exec(t) || [])[1] ||
    (() => {
      const m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/.exec(t);
      return m ? `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : "";
    })();
  const number =
    (/(?:invoice|factuur|bon|delivery note|pakbon)\s*(?:no\.?|nr\.?|number|nummer|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{2,20})/i.exec(t) ||
      [])[1] || "";
  return { date, number };
}

/* ================= PDF (text, and the JPEG pictures of scanned pages) ================= */
/* PDF values: numbers, booleans, null, names ("/Name"), strings {s}, references {r}, operators {op}, arrays, dictionaries. */
type PV = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function pv(s: string, start: number, depth = 0): [PV, number] {
  let i = start;
  const n = s.length;
  if (depth > 64) throw new Error("too deeply nested");
  const ws = () => {
    for (;;) {
      while (i < n && /[\s\0]/.test(s[i]!)) i++;
      if (s[i] === "%") {
        while (i < n && s[i] !== "\n" && s[i] !== "\r") i++;
      } else break;
    }
  };
  ws();
  const c = s[i];
  if (c === "<" && s[i + 1] === "<") {
    i += 2;
    const o: Record<string, PV> = {};
    for (;;) {
      ws();
      if (i >= n) break;
      if (s[i] === ">" && s[i + 1] === ">") {
        i += 2;
        break;
      }
      if (s[i] !== "/") {
        i++;
        continue;
      }
      const [k, j] = pv(s, i, depth + 1);
      i = j;
      const [v, j2] = pv(s, i, depth + 1);
      i = j2;
      o[String(k).slice(1)] = v;
    }
    return [o, i];
  }
  if (c === "[") {
    i++;
    const a: PV[] = [];
    for (;;) {
      ws();
      if (i >= n) break;
      if (s[i] === "]") {
        i++;
        break;
      }
      const [v, j] = pv(s, i, depth + 1);
      i = j;
      a.push(v);
    }
    return [a, i];
  }
  if (c === "(") {
    let d = 1;
    i++;
    const out: number[] = [];
    while (i < n && d) {
      const ch = s[i++]!;
      if (ch === "\\") {
        const e = s[i++] ?? "";
        if (/[0-7]/.test(e)) {
          let o = e;
          while (o.length < 3 && /[0-7]/.test(s[i] ?? "")) o += s[i++];
          out.push(parseInt(o, 8) & 255);
        } else out.push(({ n: 10, r: 13, t: 9, b: 8, f: 12 } as Record<string, number>)[e] ?? e.charCodeAt(0));
      } else if (ch === "(") {
        d++;
        out.push(40);
      } else if (ch === ")") {
        d--;
        if (d) out.push(41);
      } else out.push(ch.charCodeAt(0) & 255);
    }
    return [{ s: Buffer.from(out) }, i];
  }
  if (c === "<") {
    let e = s.indexOf(">", i);
    if (e < 0) e = n;
    const h = s.slice(i + 1, e).replace(/\s/g, "");
    return [{ s: Buffer.from(h.length % 2 ? `${h}0` : h, "hex") }, e + 1];
  }
  if (c === "/") {
    let j = i + 1;
    while (j < n && !/[\s\0()<>[\]{}/%]/.test(s[j]!)) j++;
    return [s.slice(i, j).replace(/#([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), j];
  }
  const m = /^[+-]?(\d+\.?\d*|\.\d+)/.exec(s.slice(i, i + 40));
  if (m) {
    const after = s.slice(i + m[0].length, i + m[0].length + 24);
    const r = /^\s+(\d+)\s+R(?![A-Za-z])/.exec(after);
    if (r && /^\d+$/.test(m[0])) return [{ r: +m[0] }, i + m[0].length + r[0].length];
    return [parseFloat(m[0]), i + m[0].length];
  }
  let j = i;
  while (j < n && !/[\s\0()<>[\]{}/%]/.test(s[j]!)) j++;
  if (j === i) j = i + 1;
  const w = s.slice(i, j);
  return [w === "true" ? true : w === "false" ? false : w === "null" ? null : { op: w }, j];
}

function a85(b: Buffer): Buffer {
  const t = b
    .toString("latin1")
    .replace(/^\s*<~/, "")
    .replace(/~>[\s\S]*$/, "")
    .replace(/\s/g, "");
  const out: number[] = [];
  let g: number[] = [];
  for (const ch of t) {
    if (ch === "z" && !g.length) {
      out.push(0, 0, 0, 0);
      continue;
    }
    g.push(ch.charCodeAt(0) - 33);
    if (g.length === 5) {
      let v = 0;
      for (const d of g) v = v * 85 + d;
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      g = [];
    }
  }
  if (g.length > 1) {
    const k = g.length;
    while (g.length < 5) g.push(84);
    let v = 0;
    for (const d of g) v = v * 85 + d;
    out.push(...[(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].slice(0, k - 1));
  }
  return Buffer.from(out);
}

const MAX_STREAM = 32 * 1024 * 1024;
/** All streams of one PDF together: many small streams can each unpack to the per-stream limit. */
const MAX_PDF_UNPACKED = 96 * 1024 * 1024;
const inflate = (b: Buffer, max = MAX_STREAM): Buffer | null => {
  if (max <= 0) return null;
  try {
    return inflateSync(b, { maxOutputLength: max });
  } catch {
    try {
      return inflateSync(b, { finishFlush: zc.Z_SYNC_FLUSH, maxOutputLength: max });
    } catch {
      return null;
    }
  }
};

interface PdfObj {
  val: PV;
  raw: Buffer | null;
  dec?: Buffer | null;
}

export function parsePdf(input: Uint8Array): { lines: string[]; images: Buffer[] } {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const s = buf.toString("latin1");
  const objs = new Map<number, PdfObj>();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    let val: PV;
    let j: number;
    try {
      [val, j] = pv(s, m.index + m[0].length);
    } catch {
      continue;
    }
    const o: PdfObj = { val, raw: null };
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const st = /^\s*stream\r?\n?/.exec(s.slice(j, j + 12));
      if (st) {
        const a = j + st[0].length;
        const e = s.indexOf("endstream", a);
        if (e > 0) {
          let raw = buf.subarray(a, e);
          re.lastIndex = e;
          if (raw.length && raw[raw.length - 1] === 10) raw = raw.subarray(0, -1);
          if (raw.length && raw[raw.length - 1] === 13) raw = raw.subarray(0, -1);
          o.raw = raw;
        }
      }
    }
    objs.set(+m[1]!, o);
  }
  const get = (v: PV): PV => {
    for (let k = 0; v && typeof v === "object" && v.r != null && k < 8; k++) {
      const o = objs.get(v.r);
      v = o ? o.val : null;
    }
    return v;
  };
  const filters = (d: PV): string[] => {
    const f = get(d.Filter);
    return (Array.isArray(f) ? f.map(get) : f ? [f] : []).map(String);
  };
  let unpackedLeft = MAX_PDF_UNPACKED;
  const decoded = (o: PdfObj | undefined): Buffer | null => {
    if (!o || !o.raw) return null;
    if (o.dec !== undefined) return o.dec;
    let b: Buffer | null = o.raw;
    for (const f of filters(o.val)) {
      if (!b) break;
      if (/Flate/.test(f)) {
        b = inflate(b, Math.min(MAX_STREAM, unpackedLeft));
        if (b) unpackedLeft -= b.length;
      } else if (/ASCII85/.test(f)) b = a85(b);
      else if (/ASCIIHex/.test(f)) b = Buffer.from(b.toString("latin1").replace(/[^0-9a-fA-F]/g, ""), "hex");
      else if (!/DCT/.test(f)) {
        b = null;
        break;
      }
    }
    return (o.dec = b);
  };
  for (const [, o] of [...objs]) {
    if (!o.val || o.val.Type !== "/ObjStm") continue;
    const d = decoded(o);
    if (!d) continue;
    const t = d.toString("latin1");
    const N = Math.min(Number(get(o.val.N)) || 0, 100_000);
    const F = Number(get(o.val.First)) || 0;
    const head = t.slice(0, F).trim().split(/\s+/).map(Number);
    for (let k = 0; k < N; k++) {
      try {
        const [val] = pv(t, F + head[k * 2 + 1]!);
        if (!objs.has(head[k * 2]!)) objs.set(head[k * 2]!, { val, raw: null });
      } catch {
        /* skip */
      }
    }
  }
  /* pages in order */
  const pages: { page: PV; res: PV }[] = [];
  const seen = new Set<PV>();
  const walk = (nodeRef: PV, inherit: PV) => {
    const node = get(nodeRef);
    if (!node || typeof node !== "object" || seen.has(node) || pages.length > 500) return;
    seen.add(node);
    const res = node.Resources != null ? node.Resources : inherit;
    if (node.Type === "/Pages" || node.Kids) (get(node.Kids) || []).forEach((k: PV) => walk(k, res));
    else if (node.Type === "/Page") pages.push({ page: node, res });
  };
  const cat = [...objs.values()].find((o) => o.val && o.val.Type === "/Catalog");
  if (cat) walk(cat.val.Pages, null);
  if (!pages.length) for (const o of objs.values()) if (o.val && o.val.Type === "/Page") pages.push({ page: o.val, res: o.val.Resources });
  const fonts = new Map<PV, Font>();
  const fontOf = (fdRef: PV): Font | null => {
    const fd = get(fdRef);
    if (!fd) return null;
    if (fonts.has(fd)) return fonts.get(fd)!;
    const f: Font = { type0: fd.Subtype === "/Type0", map: null };
    if (fd.ToUnicode) {
      const d = decoded(objs.get(fd.ToUnicode.r));
      if (d) f.map = parseCMap(d.toString("latin1"));
    }
    fonts.set(fd, f);
    return f;
  };
  const textLines: string[] = [];
  const images: Buffer[] = [];
  for (const { page, res } of pages) {
    const R = get(res) || {};
    const fontDict = get(R.Font) || {};
    const xo = get(R.XObject) || {};
    const F: Record<string, Font | null> = {};
    for (const [k, v] of Object.entries(fontDict)) F[`/${k}`] = fontOf(v);
    const cs = get(page.Contents);
    const refs: PV[] = Array.isArray(cs) ? cs : cs ? [page.Contents] : [];
    let content = "";
    for (const r of refs) {
      const d = decoded(objs.get(r?.r));
      if (d) content += `${d.toString("latin1")}\n`;
    }
    try {
      textLines.push(...pageText(content, F));
    } catch {
      /* unreadable page */
    }
    for (const v of Object.values(xo) as PV[]) {
      const o = v && v.r != null ? objs.get(v.r) : undefined;
      if (!o || !o.val || o.val.Subtype !== "/Image") continue;
      if (!filters(o.val).some((f) => /DCT/.test(f))) continue;
      if (get(o.val.Width) < 300 || get(o.val.Height) < 300) continue;
      const d = decoded(o);
      if (d && d[0] === 0xff && d[1] === 0xd8) images.push(d);
    }
  }
  return { lines: textLines, images };
}

interface Font {
  type0: boolean;
  map: Map<number, string> | null;
}

function parseCMap(t: string): Map<number, string> {
  const m = new Map<number, string>();
  const uni = (h: string) => {
    if (h.length <= 2) return String.fromCharCode(parseInt(h, 16));
    let o = "";
    for (let i = 0; i + 4 <= h.length; i += 4) o += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    return o;
  };
  for (const b of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const x of b[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) m.set(parseInt(x[1]!, 16), uni(x[2]!));
  for (const b of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const x of b[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(x[1]!, 16);
      const hi = parseInt(x[2]!, 16);
      if (hi - lo > 65535) continue;
      if (x[3]) {
        const base = uni(x[3]);
        for (let c = lo; c <= hi; c++) m.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - lo));
      } else {
        const arr = [...x[4]!.matchAll(/<([0-9a-fA-F]+)>/g)].map((y) => uni(y[1]!));
        for (let c = lo; c <= hi && c - lo < arr.length; c++) m.set(c, arr[c - lo]!);
      }
    }
  }
  return m;
}

function pageText(content: string, F: Record<string, Font | null>): string[] {
  type Piece = { x: number; y: number; fs: number; text: string };
  const pieces: Piece[] = [];
  let stack: PV[] = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const saved: number[][] = [];
  let font: Font | null = null;
  let fs = 10;
  let x = 0;
  let y = 0;
  let lx = 0;
  let ly = 0;
  let lead = 0;
  let cur: Piece | null = null;
  const mul = (a: number[], b: number[]) => [
    a[0]! * b[0]! + a[1]! * b[2]!,
    a[0]! * b[1]! + a[1]! * b[3]!,
    a[2]! * b[0]! + a[3]! * b[2]!,
    a[2]! * b[1]! + a[3]! * b[3]!,
    a[4]! * b[0]! + a[5]! * b[2]! + b[4]!,
    a[4]! * b[1]! + a[5]! * b[3]! + b[5]!,
  ];
  const start = () => {
    const px = x * ctm[0]! + y * ctm[2]! + ctm[4]!;
    const py = x * ctm[1]! + y * ctm[3]! + ctm[5]!;
    cur = { x: px, y: py, fs: Math.abs(fs * (ctm[3] || 1)) || 10, text: "" };
    pieces.push(cur);
  };
  const show = (b: Buffer) => {
    if (!cur) start();
    const c = cur!;
    if (!font) {
      c.text += b.toString("latin1");
      return;
    }
    if (font.type0) {
      if (!font.map) return;
      for (let i = 0; i + 1 < b.length; i += 2) c.text += font.map.get((b[i]! << 8) | b[i + 1]!) || "";
    } else for (const ch of b) c.text += font.map && font.map.has(ch) ? font.map.get(ch) : String.fromCharCode(ch);
  };
  let i = 0;
  const n = content.length;
  while (i < n) {
    let v: PV;
    let j: number;
    try {
      [v, j] = pv(content, i);
    } catch {
      break;
    }
    if (j <= i) break;
    i = j;
    if (v && typeof v === "object" && v.op !== undefined) {
      const op = v.op as string;
      const a = stack;
      stack = [];
      switch (op) {
        case "q":
          saved.push(ctm.slice());
          break;
        case "Q":
          if (saved.length) ctm = saved.pop()!;
          break;
        case "cm":
          if (a.length >= 6) ctm = mul(a.slice(-6), ctm);
          break;
        case "BT":
          x = y = lx = ly = 0;
          cur = null;
          break;
        case "Tf":
          font = F[a[0]] || null;
          fs = Number(a[1]) || fs;
          cur = null;
          break;
        case "TL":
          lead = Number(a[0]) || 0;
          break;
        case "Tm":
          if (a.length >= 6) {
            x = lx = a[4];
            y = ly = a[5];
            start();
          }
          break;
        case "Td":
          lx += Number(a[0]) || 0;
          ly += Number(a[1]) || 0;
          x = lx;
          y = ly;
          start();
          break;
        case "TD":
          lead = -(Number(a[1]) || 0);
          lx += Number(a[0]) || 0;
          ly += Number(a[1]) || 0;
          x = lx;
          y = ly;
          start();
          break;
        case "T*":
          ly -= lead;
          x = lx;
          y = ly;
          start();
          break;
        case "Tj":
          if (a[0] && a[0].s) show(a[0].s);
          break;
        case "'":
          ly -= lead;
          x = lx;
          y = ly;
          start();
          if (a[0] && a[0].s) show(a[0].s);
          break;
        case '"':
          ly -= lead;
          x = lx;
          y = ly;
          start();
          if (a[2] && a[2].s) show(a[2].s);
          break;
        case "TJ":
          if (Array.isArray(a[0]))
            for (const e of a[0]) {
              if (e && e.s) show(e.s);
              else if (typeof e === "number" && e < -300 && cur) (cur as Piece).text += " ";
            }
          break;
        case "BI": {
          const e = content.indexOf("EI", i);
          i = e < 0 ? n : e + 2;
          break;
        }
        default:
          break;
      }
    } else stack.push(v);
  }
  /* pieces -> lines: same height = same line, left to right; a gap means a new column */
  const ps = pieces.filter((p) => p.text.trim()).sort((p, q) => q.y - p.y || p.x - q.x);
  const lines: { y: number; p: Piece[] }[] = [];
  for (const p of ps) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(L.y - p.y) <= Math.max(2, p.fs * 0.45)) L.p.push(p);
    else lines.push({ y: p.y, p: [p] });
  }
  return lines.map((L) => {
    L.p.sort((p, q) => p.x - q.x);
    let out = "";
    let end: number | null = null;
    let prev = "";
    for (const p of L.p) {
      const t = p.text.replace(/\s+$/, "");
      if (end != null) out += prev.length === 1 && p.x - end < p.fs * 0.9 ? "" : p.x - end < p.fs * 0.35 ? " " : "  ";
      prev = t;
      out += t.replace(/^\s+/, "");
      end = p.x + t.length * p.fs * 0.5;
    }
    return out;
  });
}

/* ================= sniffing ================= */
export type InvoiceKind = "pdf" | "xlsx" | "image" | "csv";
export function sniffInvoice(input: Uint8Array): { kind: InvoiceKind; mime: string } | null {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (buf.length > 4 && buf.subarray(0, 4).toString("latin1") === "%PDF") return { kind: "pdf", mime: "application/pdf" };
  if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
    try {
      if (readZip(buf).some((e) => e.name === "xl/workbook.xml"))
        return { kind: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    } catch {
      /* not a workbook */
    }
    return null;
  }
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: "image", mime: "image/jpeg" };
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { kind: "image", mime: "image/png" };
  if (buf.length > 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP")
    return { kind: "image", mime: "image/webp" };
  const head = buf.subarray(0, 4000).toString("latin1");
  if (!/[\0-\x08\x0e-\x1f]/.test(head) && /[,;\t|]/.test(head)) return { kind: "csv", mime: "text/csv" };
  return null;
}
function csvText(buf: Uint8Array): string {
  const t = new TextDecoder("utf-8").decode(buf);
  if (!t.includes("�")) return t;
  try {
    return new TextDecoder("windows-1252").decode(buf);
  } catch {
    return t;
  }
}

/* ================= one entry point ================= */
export type ReaderId = "builtin" | "tesseract" | "ai";
export interface ReadResult {
  kind: InvoiceKind;
  mime: string;
  lines: InvoiceLine[];
  vendor: string;
  date: string;
  number: string;
  used: ReaderId;
  warnings: string[];
}
export interface ReaderTools {
  ocr?: (image: Buffer) => Promise<string>;
  ai?: (
    bytes: Buffer,
    file: { kind: InvoiceKind; mime: string },
  ) => Promise<{ lines: InvoiceLine[]; vendor: string; date: string; number: string }>;
}

export const UNSUPPORTED_FILE = "That file type isn't supported. Use a PDF, a photo (JPG, PNG, WebP), a CSV file or an Excel (.xlsx) file.";

export async function readInvoice(input: Uint8Array, reader: ReaderId, tools: ReaderTools = {}): Promise<ReadResult> {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const sn = sniffInvoice(buf);
  if (!sn) throw new Error(UNSUPPORTED_FILE);
  const out: ReadResult = { kind: sn.kind, mime: sn.mime, lines: [], vendor: "", date: "", number: "", used: "builtin", warnings: [] };
  const facts = (txt: string) => {
    const f = headerFacts(txt);
    out.date = out.date || f.date;
    out.number = out.number || f.number;
  };
  const ocrText = async (img: Buffer) => {
    if (!tools.ocr) throw new Error("Tesseract isn't switched on.");
    return tools.ocr(img);
  };
  const noOcrLines = "Tesseract found no invoice lines. A clearer, straight photo or the AI reader may do better.";
  if (sn.kind === "csv") {
    const t = csvText(buf);
    out.lines = tableLines(parseCsv(t));
    facts(t);
    return out;
  }
  if (sn.kind === "xlsx") {
    const rows = parseXlsx(buf);
    out.lines = tableLines(rows);
    facts(
      rows
        .slice(0, 15)
        .map((r) => r.join(" "))
        .join("\n"),
    );
    return out;
  }
  if (reader === "ai") {
    if (!tools.ai) throw new Error("The AI reader isn't set up.");
    const r = await tools.ai(buf, sn);
    Object.assign(out, { lines: r.lines, vendor: r.vendor, date: r.date, number: r.number, used: "ai" });
    return out;
  }
  if (sn.kind === "pdf") {
    const p = parsePdf(buf);
    const txt = p.lines.join("\n");
    if (reader !== "tesseract" || (/[A-Za-z]{3,}[\s\S]*\d/.test(txt) && txt.replace(/\s/g, "").length > 80)) {
      out.lines = linesFromText(p.lines);
      facts(txt);
      if (!out.lines.length && txt.replace(/\s/g, "").length < 40)
        out.warnings.push("This PDF has no readable text, so it looks like a scan. Choose Tesseract or the AI reader.");
      else if (!out.lines.length)
        out.warnings.push(
          "No invoice lines were recognised in the text of this PDF. Try the AI reader, or import a CSV or Excel file from the supplier.",
        );
      return out;
    }
    if (!p.images.length) {
      out.warnings.push("No pictures that can be read were found in this PDF. Try the AI reader, or save the pages as photos.");
      return out;
    }
    const all: string[] = [];
    for (const im of p.images.slice(0, 6)) all.push(await ocrText(im));
    const t = all.join("\n");
    out.lines = linesFromText(t.split(/\r?\n/));
    facts(t);
    out.used = "tesseract";
    if (!out.lines.length) out.warnings.push(noOcrLines);
    return out;
  }
  if (reader === "tesseract") {
    const t = await ocrText(buf);
    out.lines = linesFromText(t.split(/\r?\n/));
    facts(t);
    out.used = "tesseract";
    if (!out.lines.length) out.warnings.push(noOcrLines);
    return out;
  }
  throw new Error("The built-in reader can't read pictures. Choose Tesseract or the AI reader.");
}

/**
 * The pack an invoice line's price is for: a weight or volume quantity unit
 * ("2 kg at 3.10"), a size in the description ("Butter 250 g"), or (assumed)
 * the pack the price list already has.
 */
export function packFor(
  line: Pick<InvoiceLine, "description" | "qtyUnit" | "unitPrice">,
  existing: { packQty: number | null; packUnit: string | null } | null,
): { price: number; packQty: number; packUnit: string; from: "quantity unit" | "description" | "assumed"; assumed?: true } {
  const d = parseSize(line.description);
  const qu = line.qtyUnit && line.qtyUnit !== "each" ? line.qtyUnit : null;
  if (qu) return { price: line.unitPrice, packQty: 1, packUnit: qu, from: "quantity unit" };
  if (d) return { price: line.unitPrice, packQty: d.value, packUnit: d.unit, from: "description" };
  if (existing && Number(existing.packQty) > 0 && existing.packUnit)
    return { price: line.unitPrice, packQty: Number(existing.packQty), packUnit: existing.packUnit, from: "assumed", assumed: true };
  return { price: line.unitPrice, packQty: 1, packUnit: "each", from: "assumed", assumed: true };
}
