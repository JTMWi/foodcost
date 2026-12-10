import { fold } from "./text.ts";

/** Matching a recipe's ingredient wording against the price list. Ported from legacy/importer.js. */

const STOP = new Set([
  "all",
  "purpose",
  "fresh",
  "freshly",
  "finely",
  "roughly",
  "coarsely",
  "chopped",
  "diced",
  "sliced",
  "minced",
  "grated",
  "peeled",
  "large",
  "small",
  "medium",
  "big",
  "ripe",
  "raw",
  "whole",
  "organic",
  "good",
  "quality",
  "extra",
  "virgin",
  "the",
  "a",
  "an",
  "of",
  "and",
  "or",
  "de",
  "het",
  "een",
  "van",
  "en",
  "vers",
  "verse",
  "gesneden",
  "gehakt",
  "geraspte",
  "grote",
  "kleine",
  "middelgrote",
  "biologische",
]);

function singular(w: string) {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(oes|ses|xes|ches|shes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

export const tokens = (s: string, keepStop = false) =>
  fold(s)
    .replace(/\([^)]*\)/g, " ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular)
    .filter((w) => keepStop || !STOP.has(w));

export function score(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  if (ta.join(" ") === tb.join(" ")) return 0.95;
  const sa = new Set(ta);
  const sb = new Set(tb);
  const inter = [...sa].filter((x) => sb.has(x)).length;
  const small = sa.size <= sb.size ? sa : sb;
  const big = sa.size <= sb.size ? sb : sa;
  if ([...small].every((x) => big.has(x))) return 0.8 - Math.min(0.15, (big.size - small.size) * 0.05);
  return inter / (sa.size + sb.size - inter);
}

const AUTO = 0.75;

export interface Named {
  id: string;
  name: string;
  kind: "ingredient" | "group";
}
export interface MatchResult {
  type: "exact" | "close" | "none" | "learned";
  /** The chosen entry, when the score is high enough. */
  pick: Named | null;
  score: number;
  candidates: (Named & { score: number })[];
}

export function match(name: string, names: Named[]): MatchResult {
  const k = String(name || "")
    .trim()
    .toLowerCase();
  if (!k) return { type: "none", pick: null, score: 0, candidates: [] };
  const exact = names.find((x) => x.name.toLowerCase() === k);
  const all = names
    .map((x) => ({ ...x, score: exact && x === exact ? 1 : score(name, x.name) }))
    .filter((x) => x.score >= 0.4)
    .sort((x, y) => y.score - x.score || x.name.length - y.name.length)
    .slice(0, 5);
  const top = all[0];
  if (!top) return { type: "none", pick: null, score: 0, candidates: [] };
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    type: top.score >= 1 ? "exact" : top.score >= AUTO ? "close" : "none",
    pick: top.score >= AUTO ? { id: top.id, name: top.name, kind: top.kind } : null,
    score: round(top.score),
    candidates: all.map((x) => ({ id: x.id, name: x.name, kind: x.kind, score: round(x.score) })),
  };
}

/** A readable price-list name for a new ingredient: "finely chopped red onions" -> "Red onions". */
export function newName(n: string): string {
  const t = String(n || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = t.split(" ");
  const cleaned =
    words
      .filter((w) => !STOP.has(fold(w)) || words.length === 1)
      .join(" ")
      .trim() || t;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}
