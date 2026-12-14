import { parseSize } from "./barcode.ts";
import { UNIT_WORDS } from "./lines.ts";
import { fold } from "./text.ts";
import { parsePdf } from "./pdf-read.ts";
import { parseXlsx } from "./xlsx-read.ts";
import { readZip } from "./zip.ts";

export { parsePdf, PdfLockedError, PdfTooHeavyError } from "./pdf-read.ts";
export { parseXlsx } from "./xlsx-read.ts";

/**
 * Invoice and delivery-note readers. Every reader turns a file into the same
 * plain lines: { raw, description, sku, qty, qtyUnit, unitPrice, total }, with
 * money in euros as printed (the caller turns it into cents).
 *   builtin    CSV, Excel (.xlsx, read by read-excel-file in xlsx-read.ts) and PDFs that contain text
 *              (read by PDF.js through unpdf in pdf-read.ts); nothing leaves the server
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
  /** The printed price before the line's discount, only when the invoice gives a discount (then `unitPrice` is the price after it). */
  listPrice?: number;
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

/** A street and number ("Mechelsesteenweg 27", "Rue de la Loi 16"): a delivery or invoice address, never a product. */
const ADDRESS = /\b[\p{L}'-]*(straat|steenweg|laan|plein|dreef|baan|lei|weg|street|road|avenue|boulevard|rue|strasse)\s+\d+[a-z]?\b/iu;
/** Lines read from a table whose quantity is followed by a code (`2 CU`): only these may continue on the next line. */
const COLUMN_LINES = new WeakSet<InvoiceLine>();

/**
 * Order confirmations and wholesale invoices print `article, description, quantity, unit code, unit price,
 * [promo %], subtotal, [discount %], total, VAT`. Finds the quantity before an unknown unit code (CU, DS, ...)
 * followed by at least two amounts; null when the line has another shape.
 */
function columnLayout(toks: string[]) {
  for (let k = 1; k < toks.length - 3; k++) {
    if (!/^\d{1,5}$/.test(toks[k]!) || !/^[A-Z]{1,3}$/.test(toks[k + 1]!) || qtyUnit(toks[k + 1]) != null) continue;
    const rest = toks.slice(k + 2);
    const amounts = rest.filter((x) => !x.endsWith("%") && numTok(x)).map((x) => money(x)!);
    if (rest.some((x) => !numTok(x) && !/^\d{1,2}([.,]\d+)?%$/.test(x)) || amounts.length < 2) continue;
    const qty = Number(toks[k]);
    const price = amounts[0]!;
    if (!(qty > 0 && price > 0)) continue;
    const sub = amounts.slice(1).find((v) => Math.abs(qty * price - v) <= Math.max(0.02, v * 0.012));
    /* `..., subtotal, discount %, total`: the discount counts only when subtotal less that percentage gives the total */
    const net = amounts[amounts.length - 1]!;
    const pct = amounts[amounts.length - 2]!;
    const base = sub ?? qty * price;
    if (amounts.length >= 3 && pct > 0 && pct < 100 && net < base && Math.abs(base * (1 - pct / 100) - net) <= 0.02)
      return { idx: k, qty, price: r4(price * (1 - pct / 100)), total: net, list: price };
    return { idx: k, qty, price, total: sub ?? r4(qty * price), list: 0 };
  }
  return null;
}

export function parseTextLine(line: string): InvoiceLine | null {
  const t = clean(line, 400)
    .replace(/\|/g, " ")
    .replace(/(\d) %/g, "$1%");
  if (!t || t.length < 4) return null;
  const toks = t.split(" ");
  const col = columnLayout(toks);
  if (col) {
    const l = describe(toks.slice(0, col.idx), line, col.qty, "each", col.price, col.total);
    if (l) {
      if (col.list) l.listPrice = col.list;
      COLUMN_LINES.add(l);
    }
    return l;
  }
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
    if (numTok(k)) {
      // "1.250 kg" is one and a quarter kilos, not 1250: a point with three digits before a weight or volume unit is a decimal point.
      const decimalPoint = /^\d{1,3}\.\d{3}$/.test(k) && /^(kg|g|gr|l|lt|ltr|ml|cl)$/i.test(tail[j + 1] ?? "");
      nums.push({ v: decimalPoint ? Number(k) : money(k)!, unit: null, idx: i + j });
    } else if (UNIT_TAIL.test(k) && nums.length && !nums[nums.length - 1]!.unit && nums[nums.length - 1]!.idx === i + j - 1)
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
  return describe(head, line, q, unit, u, tot);
}

/** The description and article number out of the words before the numbers; null for a line that is no product. */
function describe(head: string[], line: string, q: number | null, unit: string | null, u: number, tot: number | null): InvoiceLine | null {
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
  } else if (parts.length > 1 && /^\d{3,}$/.test(parts[0]!)) {
    sku = parts.shift()!;
    desc = parts.join(" ");
  }
  if (
    desc.length < 3 ||
    !/[a-zA-Z]{2}/.test(desc) ||
    SKIP_LINE.test(desc) ||
    ADDRESS.test(desc) ||
    /^(subtotal|totaal|total|btw|vat|tax)/i.test(desc.replace(/\s/g, ""))
  )
    return null;
  return { raw: clean(line, 300), description: desc, sku, qty: q, qtyUnit: unit, unitPrice: u, total: tot };
}
/**
 * Lines of text to invoice lines. A long description wraps onto the next line in a table ("HEINZ KETCHUP TUBE" /
 * "875ML"); in a table with a unit-code column that wrapped part is added to the line above it.
 */
export function linesFromText(lines: string[]): InvoiceLine[] {
  const out: InvoiceLine[] = [];
  let last: InvoiceLine | null = null;
  for (const text of lines) {
    const l = parseTextLine(text);
    if (l) {
      out.push(l);
      last = COLUMN_LINES.has(l) ? l : null;
    } else if (last && /[\p{L}\d]/u.test(text) && text.length <= 60 && !SKIP_LINE.test(text) && !/^\W*P\. ?\d+\W*$/.test(text)) {
      last.description = clean(`${last.description} ${text}`);
      last.raw = clean(`${last.raw} ${text}`, 300);
    } else last = null;
  }
  return out;
}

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
      // Same rule as in a text line: "1.250" with kg beside it is 1.25 kilos, not 1250.
      const qCell = g("qty");
      const decimalPoint = /^\d{1,3}\.\d{3}$/.test(qCell) && /^(kg|g|gr|l|lt|ltr|ml|cl)$/i.test(g("unit"));
      const q = decimalPoint ? Number(qCell) : money(qCell);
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
  /** The charge lines left out of `lines` (transport, deposits): no prices, but money paid to the supplier. */
  charges?: InvoiceLine[];
}
export interface ReaderTools {
  ocr?: (image: Buffer) => Promise<string>;
  ai?: (
    bytes: Buffer,
    file: { kind: InvoiceKind; mime: string },
  ) => Promise<{ lines: InvoiceLine[]; vendor: string; date: string; number: string }>;
}

export const UNSUPPORTED_FILE = "That file type isn't supported. Use a PDF, a photo (JPG, PNG, WebP), a CSV file or an Excel (.xlsx) file.";

async function readInvoiceLines(input: Uint8Array, reader: ReaderId, tools: ReaderTools = {}): Promise<ReadResult> {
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
    const rows = await parseXlsx(buf);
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
    const p = await parsePdf(buf);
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

/** Deposits (empties), transport and other charges that are on an invoice but are not something bought to cook with. */
const NOT_A_PRODUCT =
  /\b(leeggoed|statiegeld|emballage|consigne|deposit|pallets?|paletten|transport|transportkosten|vracht|levering|leveringskosten|bezorg\w*|delivery charge|fuel|brandstof|toeslag|surcharge|portkosten|verzendkosten|handling)\b/i;

const names = (ls: InvoiceLine[]) => {
  const shown = ls.slice(0, 4).map((l) => l.description);
  return shown.join(", ") + (ls.length > shown.length ? ` and ${ls.length - shown.length} more` : "");
};

/**
 * Reads an invoice, then leaves out what is not a price of something bought: deposits and transport, and credit lines
 * (a minus on the quantity or the total). Each is said in a warning, so a person sees what was left out and why.
 */
export async function readInvoice(input: Uint8Array, reader: ReaderId, tools: ReaderTools = {}): Promise<ReadResult> {
  const out = await readInvoiceLines(input, reader, tools);
  if (!out.lines.length && !out.warnings.length)
    out.warnings.push("No invoice lines were found in this file. Check that it is the invoice, or try another reader.");
  const fees = out.lines.filter((l) => NOT_A_PRODUCT.test(l.description));
  const credits = out.lines.filter((l) => !fees.includes(l) && ((l.total ?? 0) < 0 || (l.qty ?? 0) < 0));
  if (!fees.length && !credits.length) return out;
  out.lines = out.lines.filter((l) => !fees.includes(l) && !credits.includes(l));
  if (fees.length) {
    out.warnings.push(`Left out because they are charges, not products: ${names(fees)}.`);
    out.charges = fees;
  }
  if (credits.length)
    out.warnings.push(
      `Left out because they are credits (a minus), which are not prices: ${names(credits)}. Check the credit note by hand.`,
    );
  return out;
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
