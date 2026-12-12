import type { Nutrition } from "@foodcost/costing";
import { asList, clean, decode, stripTags } from "./text.ts";
import { recipeTimes, type RecipeTimes } from "./times.ts";

/**
 * Reading recipes from web pages (schema.org Recipe, as JSON-LD) and from
 * Mealie's REST API into one shape. Ported from legacy/importer.js.
 */

export interface MealieLine {
  parsed: { q: number; unit: string; units: string[]; name: string; note: string };
  text: string;
}

export interface Source {
  name: string;
  servings: number | null;
  /** Plain lines, or lines Mealie already split up. */
  ingredients: (string | MealieLine)[];
  steps: string[];
  images: string[];
  /** Per serving, as the source states it. */
  nutrition: Nutrition | null;
  url: string;
  description: string;
  /** Preparing, cooking and total time as the source states them (stage 4, ADR 0022). */
  times?: RecipeTimes | null;
}

/** "250 kcal", "10 g", "300 mg", 12 -> a number in the unit asked. */
function amount(v: unknown, want: "g" | "mg" | "kcal"): number | null {
  if (v == null || v === "") return null;
  const m = /(-?\d+(?:[.,]\d+)?)\s*([a-zA-Zµ]*)/.exec(String(v));
  if (!m) return null;
  let n = parseFloat(m[1]!.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  const u = m[2]!.toLowerCase();
  if (want === "g") {
    if (u === "mg") n /= 1000;
    else if (u === "kg") n *= 1000;
    else if (u === "µg" || u === "mcg") n /= 1e6;
  } else if (want === "mg") {
    if (u === "g") n *= 1000;
    else if (u === "µg" || u === "mcg") n /= 1000;
  } else if (u === "kj") n /= 4.184;
  return n;
}
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

/** schema.org NutritionInformation and Mealie's nutrition object share these field names. */
export function statedNutrition(n: unknown): Nutrition | null {
  if (!n || typeof n !== "object") return null;
  const o = n as Record<string, unknown>;
  const g = (k: string) => r1(amount(o[k], "g"));
  let kcal = amount(o.calories, "kcal");
  if (kcal == null && o.energy) kcal = amount(o.energy, "kcal");
  const mg = o.sodiumContent == null ? null : amount(o.sodiumContent, "mg"); // a bare number is taken as milligrams
  const out: Record<string, number | null> = {
    energyKcal: kcal == null ? null : Math.round(kcal),
    fat: g("fatContent"),
    saturates: g("saturatedFatContent"),
    carbohydrate: g("carbohydrateContent"),
    sugars: g("sugarContent"),
    fibre: g("fiberContent"),
    protein: g("proteinContent"),
    salt: mg == null ? null : r1((mg * 2.5) / 1000),
  };
  const kept = Object.fromEntries(Object.entries(out).filter(([, v]) => v != null)) as Nutrition;
  return Object.keys(kept).length ? kept : null;
}

type Node = Record<string, unknown>;
const typeIs = (n: Node, t: string) => {
  const x = n["@type"];
  return Array.isArray(x) ? x.includes(t) : x === t;
};
function walk(node: unknown, out: Node[], depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return;
  if (Array.isArray(node)) {
    for (const x of node) walk(x, out, depth + 1);
    return;
  }
  const n = node as Node;
  if (typeIs(n, "Recipe")) out.push(n);
  for (const k of ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "hasPart"]) if (n[k]) walk(n[k], out, depth + 1);
}
function jsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const body = m[1]!
      .replace(/^\s*<!--/, "")
      .replace(/-->\s*$/, "")
      .replace(/^\s*\/\/<!\[CDATA\[|\/\/\]\]>\s*$/g, "")
      .trim();
    try {
      out.push(JSON.parse(body));
    } catch {
      try {
        out.push(JSON.parse(body.replace(/[\u0000-\u001f]+/g, " ")));
      } catch {
        /* skip a bad block */
      }
    }
  }
  return out;
}
function stepTexts(ins: unknown): string[] {
  const out: string[] = [];
  const add = (v: unknown) =>
    out.push(
      ...stripTags(v)
        .split(/\n+/)
        .map((x) => clean(x))
        .filter(Boolean),
    );
  const go = (v: unknown, d: number) => {
    if (v == null || d > 4) return;
    if (typeof v === "string") {
      add(v);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) go(x, d + 1);
      return;
    }
    if (typeof v === "object") {
      const o = v as Node;
      if (o.itemListElement) {
        go(o.itemListElement, d + 1);
        return;
      }
      if (o.text) add(o.text);
      else if (o.name) add(o.name);
    }
  };
  go(ins, 0);
  return out;
}
export function servingsFrom(y: unknown): number | null {
  for (const v of asList(y)) {
    const m = /(\d+(?:[.,]\d+)?)/.exec(String(v));
    if (m) {
      const n = parseFloat(m[1]!.replace(",", "."));
      if (n > 0 && n < 1000) return n;
    }
  }
  return null;
}
function imageUrls(v: unknown): string[] {
  const out: string[] = [];
  const go = (x: unknown, d: number) => {
    if (x == null || d > 3) return;
    if (typeof x === "string") out.push(x);
    else if (Array.isArray(x)) for (const y of x) go(y, d + 1);
    else if (typeof x === "object") go((x as Node).url || (x as Node).contentUrl, d + 1);
  };
  go(v, 0);
  return out;
}
function metaContent(html: string, names: string[]): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const nm = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag);
    const ct = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (nm && ct && names.includes(nm[1]!.toLowerCase())) out.push(decode(ct[1]));
  }
  return out;
}

/** The recipe on a web page, or null when the page carries no recipe data. */
export function extractRecipe(html: string, pageUrl: string): Source | null {
  const found: Node[] = [];
  for (const b of jsonLdBlocks(html)) walk(b, found);
  const r = found.find((x) => asList(x.recipeIngredient || x.ingredients).length) || found[0];
  if (!r) return null;
  const abs = (u: string) => {
    try {
      return new URL(decode(u), pageUrl).toString();
    } catch {
      return null;
    }
  };
  // the same picture is often listed at several sizes (?resize=...): one per address without the query
  const seen = new Set<string>();
  const images = [...imageUrls(r.image), ...metaContent(html, ["og:image", "og:image:url", "twitter:image"])]
    .map(abs)
    .filter((u): u is string => !!u && /^https?:/i.test(u))
    .filter((u) => {
      const k = u.split(/[?#]/)[0]!;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 6);
  return {
    name: clean(stripTags(r.name), 120) || clean(stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1]), 120),
    servings: servingsFrom(r.recipeYield),
    ingredients: asList(r.recipeIngredient || r.ingredients)
      .map((x) => clean(stripTags(x), 300))
      .filter(Boolean),
    steps: stepTexts(r.recipeInstructions),
    images,
    nutrition: statedNutrition(r.nutrition),
    url: pageUrl,
    description: clean(stripTags(r.description), 600),
    times: recipeTimes(r),
  };
}

/** A recipe as Mealie's GET /api/recipes/{slug} returns it. */
export function mealieSource(r: Node): Source {
  const lines = asList(r.recipeIngredient)
    .map((raw): string | MealieLine => {
      if (!raw || typeof raw !== "object") return clean(stripTags(raw), 300);
      const i = raw as Node;
      const foodObj = i.food as Node | null | undefined;
      const unitObj = i.unit as Node | null | undefined;
      const food = foodObj && (foodObj.name || foodObj.pluralName);
      const unit = unitObj && (unitObj.abbreviation || unitObj.name);
      const units = unitObj ? [unitObj.abbreviation, unitObj.name, unitObj.pluralName].filter(Boolean).map(String) : [];
      const q = Number(i.quantity);
      if (food && !i.disableAmount) {
        return {
          parsed: {
            q: Number.isFinite(q) && q > 0 ? q : 0,
            unit: String(unit || ""),
            units,
            name: clean(food, 120),
            note: clean(i.note, 160),
          },
          text: clean(i.display || i.originalText || [i.quantity, unit, food, i.note].filter(Boolean).join(" "), 300),
        };
      }
      return clean(stripTags(i.originalText || i.display || i.note || i.title), 300);
    })
    .filter((x) => (typeof x === "string" ? x : x.text));
  const steps = asList(r.recipeInstructions)
    .map((s) => {
      const o = s as Node | string | null;
      return clean(stripTags(typeof o === "string" ? o : [o && o.title, o && o.text].filter(Boolean).join(": ")), 4000);
    })
    .filter(Boolean);
  const servings =
    Number(r.recipeServings) > 0
      ? Number(r.recipeServings)
      : Number(r.recipeYieldQuantity) > 0
        ? Number(r.recipeYieldQuantity)
        : servingsFrom(r.recipeYield);
  return {
    name: clean(r.name, 120),
    servings,
    ingredients: lines,
    steps,
    images: [],
    nutrition: statedNutrition(r.nutrition),
    url: "",
    description: clean(stripTags(r.description), 600),
    times: recipeTimes(r),
  };
}

/** A Mealie address as typed: "http://192.168.1.9:9925/" -> "http://192.168.1.9:9925". Throws a readable message. */
export function cleanBase(u: string): string {
  const t = String(u || "")
    .trim()
    .replace(/\/+$/, "");
  let x: URL;
  try {
    x = new URL(t);
  } catch {
    throw new Error("That isn't a valid address. Use something like http://192.168.1.9:9925");
  }
  if (x.protocol !== "http:" && x.protocol !== "https:") throw new Error("The address must start with http:// or https://");
  return x.origin + (x.pathname !== "/" ? x.pathname.replace(/\/+$/, "") : "");
}
