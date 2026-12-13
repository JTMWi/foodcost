import { clean, decode, r4 } from "./text.ts";

/**
 * Ingredient lines as recipe sites and Mealie write them ("2 1/2 cups flour,
 * sifted"), split into quantity, unit, name and note. English and Dutch unit
 * words. Ported from legacy/importer.js and checked against it.
 */

/** Unit words -> [app unit, factor]. */
// No prototype: a word such as "constructor" or "__proto__" must not find an inherited member.
export const UNIT_WORDS: Record<string, [string, number]> = Object.create(null);
const W = (u: string, f: number, ...words: string[]) => {
  for (const w of words) UNIT_WORDS[w] = [u, f];
};
W("g", 1, "g", "gr", "gram", "grams", "gramme", "grammes", "gm");
W("kg", 1, "kg", "kilo", "kilos", "kilogram", "kilograms", "kgs");
W("g", 0.001, "mg");
W("oz", 1, "oz", "ounce", "ounces");
W("lb", 1, "lb", "lbs", "pound", "pounds");
W("ml", 1, "ml", "mls", "milliliter", "milliliters", "millilitre", "millilitres");
W("ml", 10, "cl", "centiliter", "centiliters", "centilitre");
W("ml", 100, "dl", "deciliter", "deciliters", "decilitre");
W("l", 1, "l", "liter", "liters", "litre", "litres");
W("tsp", 1, "tsp", "tsps", "teaspoon", "teaspoons", "tl", "theelepel", "theelepels", "koffielepel", "koffielepels", "kl");
W("tbsp", 1, "tbsp", "tbsps", "tbs", "tblsp", "tablespoon", "tablespoons", "el", "eetlepel", "eetlepels", "eetl", "soeplepel");
W("cup", 1, "cup", "cups");
W("cup", 1, "kop", "kopje", "kopjes");
W("pt", 1, "pt", "pint", "pints");
W("qt", 1, "qt", "quart", "quarts");
W("gal", 1, "gal", "gallon", "gallons");
W("tsp", 0.0625, "pinch", "pinches", "snuf", "snufje", "mespunt", "mespuntje");
W("tsp", 0.125, "dash", "dashes");

const COUNT_WORDS = new Set([
  "stuk",
  "stuks",
  "stukje",
  "stukjes",
  "st",
  "piece",
  "pieces",
  "pc",
  "pcs",
  "whole",
  "clove",
  "cloves",
  "teen",
  "teentje",
  "teentjes",
  "tenen",
  "slice",
  "slices",
  "plak",
  "plakje",
  "plakjes",
  "blik",
  "blikje",
  "blikken",
  "can",
  "cans",
  "tin",
  "tins",
  "pack",
  "packs",
  "package",
  "pak",
  "pakje",
  "pakken",
  "bunch",
  "bunches",
  "bos",
  "bosje",
  "bosjes",
  "sprig",
  "sprigs",
  "takje",
  "takjes",
  "stalk",
  "stalks",
  "stengel",
  "stengels",
  "handful",
  "handvol",
  "jar",
  "jars",
  "pot",
  "potje",
  "stick",
  "sticks",
  "head",
  "heads",
  "krop",
  "kropje",
  "bag",
  "zak",
  "zakje",
  "bottle",
  "fles",
  "flesje",
  "knob",
  "stukje",
]);
const PLAIN_COUNT = new Set(["stuk", "stuks", "st", "piece", "pieces", "pc", "pcs", "whole", "stukje", "stukjes"]);
const NOQTY_RE =
  /\b(to taste|naar smaak|as needed|as required|nodig|voor het bakken|for frying|for serving|om te serveren|for garnish|ter garnering|optional|optioneel)\b/i;
const FRAC: Record<string, string> = {
  "½": " 1/2",
  "⅓": " 1/3",
  "⅔": " 2/3",
  "¼": " 1/4",
  "¾": " 3/4",
  "⅕": " 1/5",
  "⅖": " 2/5",
  "⅗": " 3/5",
  "⅘": " 4/5",
  "⅙": " 1/6",
  "⅚": " 5/6",
  "⅛": " 1/8",
  "⅜": " 3/8",
  "⅝": " 5/8",
  "⅞": " 7/8",
};

const NUM = "(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?)";
const QTY_RE = new RegExp("^(" + NUM + ")(?:\\s*(?:-|–|—|to|tot|à)\\s*(" + NUM + "))?");

function toNum(raw: string): number {
  const s = String(raw).trim();
  let m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s);
  if (m) return +m[1]! + +m[2]! / +m[3]!;
  m = /^(\d+)\/(\d+)$/.exec(s);
  if (m) return +m[2]! ? +m[1]! / +m[2]! : NaN;
  return parseFloat(s.replace(",", "."));
}

export interface ParsedLine {
  text: string;
  /** 0 when the line gives no amount ("salt to taste"). */
  q: number;
  u: string;
  name: string;
  note: string;
  /** A pinch, a dash or a cup measure: roughly. */
  approx: boolean;
  /** "2-3 eggs": the middle is taken. */
  range?: boolean;
}

export function parseLine(raw: unknown): ParsedLine {
  let t = decode(String(raw == null ? "" : raw)).replace(/[   ]/g, " ");
  t = t
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (c) => FRAC[c]!)
    .replace(/(\d)\s+( \d+\/\d+)/g, "$1$2")
    .replace(/(\d) (\d)\/(\d)/g, "$1 $2/$3");
  t = t
    .replace(/^[\s•·*\-–—▢☐□]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const out: ParsedLine = { text: t, q: 0, u: "each", name: "", note: "", approx: false };
  if (!t) return out;
  let rest = t;
  let q: number | null = null;
  let range = false;
  const m = QTY_RE.exec(rest);
  if (m) {
    const a = toNum(m[1]!);
    const b = m[2] ? toNum(m[2]) : null;
    if (Number.isFinite(a)) {
      q = b != null && Number.isFinite(b) && b > a ? (a + b) / 2 : a;
      range = b != null && b > a;
      rest = rest.slice(m[0].length).trim();
    }
  } else {
    const p = /^(?:a|an|een|one)?\s*(pinch|pinches|snuf|snufje|mespunt|mespuntje|dash|dashes|handful|handvol)\b(?:\s+of|\s+van)?\s*/i.exec(
      rest,
    );
    if (p) {
      q = 1;
      rest = (p[1] + " " + rest.slice(p[0].length)).trim();
    }
  }
  // "2 x 400 g" and "1 (14 oz) can"
  let mult = 1;
  let inner: [number, string] | null = null;
  if (q != null) {
    const x = new RegExp("^[x×]\\s*(" + NUM + ")").exec(rest);
    if (x) {
      mult = toNum(x[1]!);
      rest = rest.slice(x[0].length).trim();
    }
    const paren = /^\((?:about |ca\.? |approx\.? )?(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\.?\)\s*/.exec(rest);
    if (paren && UNIT_WORDS[paren[2]!.toLowerCase()]) {
      inner = [toNum(paren[1]!), paren[2]!.toLowerCase()];
      rest = rest.slice(paren[0].length).trim();
    } else {
      const p2 = /^\([^)]*\)\s*/.exec(rest);
      if (p2) {
        out.note = clean(p2[0].replace(/[()]/g, ""), 120);
        rest = rest.slice(p2[0].length).trim();
      }
    }
  }
  // unit word
  let unit: string | null = null;
  let factor = 1;
  if (q != null) {
    const w = /^([A-Za-zÀ-ÿ]+)\.?(?=\s|$|[,;(])/.exec(rest) || /^([A-Za-zÀ-ÿ]+)\./.exec(rest);
    let word = w ? w[1]!.toLowerCase() : "";
    if (word === "fl" || word === "fluid") {
      const f2 = /^(fl\.?|fluid)\s*(oz\.?|ounces?)\s*/i.exec(rest);
      if (f2) {
        unit = "fl oz";
        rest = rest.slice(f2[0].length).trim();
        word = "";
      }
    }
    if (!unit && word && UNIT_WORDS[word]) {
      [unit, factor] = UNIT_WORDS[word]!;
      if (/^(pinch|pinches|snuf|snufje|mespunt|mespuntje|dash|dashes|kop|kopje|kopjes)$/.test(word)) out.approx = true;
      rest = rest.slice(w![0].length).trim();
    } else if (!unit && word && COUNT_WORDS.has(word)) {
      unit = "each";
      if (!PLAIN_COUNT.has(word)) out.note = clean((out.note ? out.note + ", " : "") + word, 120);
      rest = rest.slice(w![0].length).trim();
    } else if (!unit) {
      const glued = /^([a-zA-Z]+)(?=\s|$|[,;(])/.exec(rest);
      if (glued && UNIT_WORDS[glued[1]!.toLowerCase()]) {
        [unit, factor] = UNIT_WORDS[glued[1]!.toLowerCase()]!;
        rest = rest.slice(glued[0].length).trim();
      }
    }
    // a repeated unit word, as in "1 3/4 cups cups milk"
    if (unit && w && w[1]) {
      const rep = new RegExp("^" + w[1].replace(/[^\w]/g, "") + "\\b\\.?\\s+", "i");
      if (rep.test(rest)) rest = rest.replace(rep, "");
    }
    // "can of tomatoes" after a bracket size
    if (inner && !unit) {
      const w3 = /^([A-Za-zÀ-ÿ]+)\.?\s*/.exec(rest);
      if (w3 && COUNT_WORDS.has(w3[1]!.toLowerCase())) rest = rest.slice(w3[0].length).trim();
    }
    const pr = /^\(([^)]*)\)\s*/.exec(rest);
    if (pr) {
      out.note = clean([out.note, pr[1]].filter(Boolean).join(", "), 120);
      rest = rest.slice(pr[0].length).trim();
    }
    rest = rest.replace(/^(of|van|de|het|d')\s+/i, "").trim();
  }
  if (inner && q != null) {
    const b = UNIT_WORDS[inner[1]]!;
    q = q * mult * inner[0];
    unit = b[0];
    factor = b[1];
    mult = 1;
  }
  if (q != null) {
    q = q * mult * factor;
    if (!unit) unit = "each";
  }
  // name and note
  let name = rest;
  let note = out.note;
  const cut = /\s*(?:,|;|\s[-–—]\s|\()\s*/.exec(name);
  if (cut && cut.index > 0) {
    const tail = name.slice(cut.index + cut[0].length).replace(/\)\s*$/, "");
    name = name.slice(0, cut.index);
    note = clean([note, tail].filter(Boolean).join(", "), 160);
  }
  if (NOQTY_RE.test(name)) name = name.replace(NOQTY_RE, "");
  name = clean(name.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, ""), 120);
  if (name && /^(and|en|or|of)\s/i.test(name)) name = name.replace(/^(and|en|or|of)\s+/i, "");
  Object.assign(out, { q: q == null || !Number.isFinite(q) ? 0 : r4(q), u: q == null ? "g" : unit || "each", name, note, range });
  if (!out.q) out.u = "g";
  return out;
}

/** Mealie's unit names ("cup", "gram", "eetlepel") through the same table. */
export function unitFromMealie(name: string, q: number): { u: string; q: number; approx: boolean } | null {
  const w = String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\.$/, "");
  if (UNIT_WORDS[w]) return { u: UNIT_WORDS[w]![0], q: q * UNIT_WORDS[w]![1], approx: /pinch|dash|snuf|mespunt/.test(w) };
  if (!w || PLAIN_COUNT.has(w) || w === "each" || w === "ea") return { u: "each", q, approx: false };
  return null;
}
