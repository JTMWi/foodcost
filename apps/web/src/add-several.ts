import { parseNumber } from "./format.ts";

/** One pasted line, read: what was understood and what is wrong with it (a `problems` entry is a key the screen words). */
export interface PastedRow {
  line: number;
  name: string;
  qty: number | null;
  unit: string | null;
  priceCents: number | null;
  supplier: string | null;
  problems: Problem[];
}
export type Problem = "noName" | "unit" | "price" | "pack" | "supplier" | "duplicate" | "repeated";

const UNIT_WORDS: Record<string, string> = {
  g: "g",
  gr: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  oz: "oz",
  lb: "lb",
  lbs: "lb",
  ml: "ml",
  cl: "cl",
  dl: "dl",
  l: "l",
  lt: "l",
  liter: "l",
  litre: "l",
  liters: "l",
  litres: "l",
  tsp: "tsp",
  tbsp: "tbsp",
  "fl oz": "fl oz",
  cup: "cup",
  cups: "cup",
  pt: "pt",
  qt: "qt",
  gal: "gal",
  each: "each",
  piece: "each",
  pieces: "each",
  pcs: "each",
  pc: "each",
  stuk: "each",
  stuks: "each",
};

/** A unit as written ("L", "pieces", "kg") to the one the app stores, or null when it is not one. */
export const unitFrom = (text: string): string | null => UNIT_WORDS[text.trim().toLowerCase().replace(/\.$/, "")] ?? null;

const NUMBER = /^(\d+(?:[.,]\d+)?)$/;
const WITH_UNIT = /^(\d+(?:[.,]\d+)?)\s*([a-zA-Z].*)$/;

function cellsOf(line: string): string[] {
  const sep = line.includes("\t") ? "\t" : line.includes(";") ? ";" : ",";
  return line.split(sep).map((c) => c.trim());
}

/** A price as typed: "32.50", "32,50", "€ 32.50". Null when it is not a number. */
export function priceOf(text: string): { cents: number | null; ok: boolean } {
  const clean = text.replace(/[€\s]/g, "");
  if (!clean) return { cents: null, ok: true };
  const n = parseNumber(clean);
  return n == null || n < 0 ? { cents: null, ok: false } : { cents: Math.round(n * 100), ok: true };
}

/**
 * Reads pasted lines, one ingredient each. Columns are separated by tabs (a spreadsheet), semicolons or commas, in this order:
 * name, pack ("5 l", or "5" and then the unit in the next column), price, supplier. Only the name is needed.
 * A first line that reads "name" or "ingredient" is a heading and is left out.
 */
export function readPasted(text: string): PastedRow[] {
  const rows: PastedRow[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = cellsOf(raw);
    if (rows.length === 0 && /^(name|ingredient|ingredients)$/i.test(cells[0] ?? "")) return;
    const row: PastedRow = { line: i + 1, name: cells[0] ?? "", qty: null, unit: null, priceCents: null, supplier: null, problems: [] };
    if (!row.name) row.problems.push("noName");
    const rest = cells.slice(1);
    let at = 0;
    // The pack: "5 l", or a bare number followed by a unit cell. A lone number is a price.
    const first = rest[at] ?? "";
    const withUnit = WITH_UNIT.exec(first);
    if (withUnit) {
      row.qty = parseNumber(withUnit[1]!);
      row.unit = unitFrom(withUnit[2]!);
      if (!row.unit) row.problems.push("unit");
      at++;
    } else if (NUMBER.test(first) && unitFrom(rest[at + 1] ?? "") != null) {
      row.qty = parseNumber(first);
      row.unit = unitFrom(rest[at + 1]!);
      at += 2;
    }
    // The price (columns left empty in a spreadsheet are skipped).
    while (rest[at] === "" && at < rest.length) at++;
    const next = rest[at] ?? "";
    if (next && /^[€\d]/.test(next.replace(/\s/g, ""))) {
      const p = priceOf(next);
      if (p.ok) row.priceCents = p.cents;
      else row.problems.push("price");
      at++;
    }
    // Anything left is the supplier.
    const left = rest.slice(at).filter(Boolean).join(" ").trim();
    if (left) row.supplier = left;
    if (row.qty != null && row.qty <= 0) row.problems.push("pack");
    rows.push(row);
  });
  return rows;
}

/** Marks what clashes with an ingredient already in the list, with an earlier line, or names a supplier that is not there. */
export function checkRows(rows: PastedRow[], known: { names: string[]; suppliers: string[] }): PastedRow[] {
  const have = new Set(known.names.map((n) => n.trim().toLowerCase()));
  const sup = new Set(known.suppliers.map((n) => n.trim().toLowerCase()));
  const seen = new Set<string>();
  return rows.map((r) => {
    const problems: Problem[] = r.problems.filter((p) => p !== "duplicate" && p !== "repeated" && p !== "supplier");
    const key = r.name.trim().toLowerCase();
    if (key && have.has(key)) problems.push("duplicate");
    else if (key && seen.has(key)) problems.push("repeated");
    if (key) seen.add(key);
    if (r.supplier && !sup.has(r.supplier.toLowerCase())) problems.push("supplier");
    return { ...r, problems };
  });
}
