import { readFileSync } from "node:fs";
import type { Nutrition } from "@foodcost/costing";

/**
 * The generic foods that ship with the app: USDA FoodData Central, Foundation Foods (public domain, CC0; FoodData Central asks to be cited).
 * Built by `scripts/build-usda-foundation.mjs` from USDA's download. They work without a network, a key or a rate limit, and carry
 * nutrition per 100 g and (where USDA weighed it) grams per ml and per piece. They never carry allergens: USDA has none, so nothing
 * here can ever say an ingredient contains none (ADR 0028).
 */
export interface BuiltinFood {
  id: string;
  name: string;
  nutrition: Nutrition;
  gramsPerMl: number | null;
  gramsPerPiece: number | null;
}
export interface BuiltinList {
  source: string;
  published: string;
  foods: BuiltinFood[];
}

let cached: BuiltinList | null = null;
/** Read on first use, so a server that never looks a food up never holds the list. */
export function builtinFoods(): BuiltinList {
  cached ??= JSON.parse(readFileSync(new URL("./data/usda-foundation.json", import.meta.url), "utf8")) as BuiltinList;
  return cached;
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    // "eggs" finds "egg"; short words and double s stay as they are.
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));

/** Foods whose name has every word of the search (a word may be started: "choc" finds "chocolate"); a name that starts with the search comes first, then the shorter name. */
export function searchBuiltin(q: string, limit: number): BuiltinFood[] {
  const want = fold(q);
  if (!want.length) return [];
  const scored: [number, BuiltinFood][] = [];
  for (const f of builtinFoods().foods) {
    const have = fold(f.name);
    if (!want.every((w) => have.some((h) => h === w || (w.length >= 3 && h.startsWith(w))))) continue;
    const first = have[0] === want[0] ? 0 : 1;
    scored.push([first * 1000 + f.name.length, f]);
  }
  return scored
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name))
    .slice(0, limit)
    .map(([, f]) => f);
}

export const builtinFood = (id: string): BuiltinFood | undefined => builtinFoods().foods.find((f) => f.id === id);
