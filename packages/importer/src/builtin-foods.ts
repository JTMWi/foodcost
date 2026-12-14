import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Nutrition } from "@foodcost/costing";

/**
 * The generic food lists that ship with the app. Each list is one folder under `foods/` (see the README there): `about.json` says
 * what it is, who to credit and under which licence, `foods.json.gz` holds the foods, `build.mjs` makes that file from the
 * publisher's download. This file reads whatever folders are there, so a list is taken out of the app by deleting its folder.
 * The lists work without a network, a key or a rate limit, and carry nutrition per 100 g and (where the publisher gives it) grams
 * per ml and per piece. They never carry allergens: none of the publishers list them, so nothing here can ever say an ingredient
 * contains none (ADR 0028).
 */
export interface BuiltinFood {
  id: string;
  name: string;
  /** The same food under another name (Ciqual's French name, the Swiss list's synonyms): found by the search, never shown instead of `name`. */
  alt?: string[];
  nutrition: Nutrition;
  gramsPerMl: number | null;
  gramsPerPiece: number | null;
}
export interface FoodListAbout {
  /** The folder's name. */
  key: string;
  name: string;
  /** The few words a search result and a saved ingredient show. */
  short: string;
  type: string;
  /** The line the publisher asks for, shown on the settings screen. */
  credit: string;
  licence: string;
  url: string;
  published: string;
  foods: number;
  /** "usda": the list is part of USDA FoodData Central, so it has no switch of its own and its ids are USDA's. */
  follows: "usda" | null;
  /** Something to know about every food of the list, shown with each result. */
  note: string;
  order: number;
}

const ROOT = new URL("./foods/", import.meta.url);
let lists: FoodListAbout[] | null = null;
/** The lists in the app, in the order their results are shown. Only the small `about.json` files are read here. */
export function foodLists(): FoodListAbout[] {
  if (lists) return lists;
  const out: FoodListAbout[] = [];
  for (const d of readdirSync(ROOT, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const about = new URL(`./${d.name}/about.json`, ROOT);
    if (!existsSync(about) || !existsSync(new URL(`./${d.name}/foods.json.gz`, ROOT))) continue;
    const a = JSON.parse(readFileSync(about, "utf8")) as Partial<FoodListAbout>;
    out.push({
      key: d.name,
      name: String(a.name ?? d.name),
      short: String(a.short ?? a.name ?? d.name),
      type: String(a.type ?? "Built in"),
      credit: String(a.credit ?? ""),
      licence: String(a.licence ?? ""),
      url: String(a.url ?? ""),
      published: String(a.published ?? ""),
      foods: Number(a.foods ?? 0),
      follows: a.follows === "usda" ? "usda" : null,
      note: String(a.note ?? ""),
      order: Number(a.order ?? 100),
    });
  }
  lists = out.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  return lists;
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

interface Loaded {
  foods: BuiltinFood[];
  /** Per food: the words of its name, then of each other name. */
  words: string[][][];
  byId: Map<string, BuiltinFood>;
}
const loaded = new Map<string, Loaded>();
/** A list's foods are read on first use, so a server that never looks a food up never holds them. */
function load(key: string): Loaded {
  let l = loaded.get(key);
  if (!l) {
    const foods = JSON.parse(gunzipSync(readFileSync(new URL(`./${key}/foods.json.gz`, ROOT))).toString("utf8")) as BuiltinFood[];
    l = { foods, words: foods.map((f) => [f.name, ...(f.alt ?? [])].map(fold)), byId: new Map(foods.map((f) => [f.id, f])) };
    loaded.set(key, l);
  }
  return l;
}
/** The foods of one list (its folder's name). */
export const builtinFoods = (key: string): BuiltinFood[] => load(key).foods;

export interface BuiltinHit {
  list: FoodListAbout;
  food: BuiltinFood;
}
/** The most one list adds to a search, so five lists that all know "butter" don't fill the screen with it. */
const PER_LIST = 4;

/**
 * Foods whose name (in any of its languages) has every word of the search; a word may be started ("choc" finds "chocolate"). A name
 * that starts with the search comes first, then the shorter name, then the list's place. `use` says which lists to look in.
 */
export function searchBuiltin(q: string, limit: number, use: (list: FoodListAbout) => boolean = () => true): BuiltinHit[] {
  const want = fold(q);
  if (!want.length) return [];
  const all: [number, BuiltinHit][] = [];
  for (const list of foodLists()) {
    if (!use(list)) continue;
    const { foods, words } = load(list.key);
    const scored: [number, BuiltinHit][] = [];
    for (let i = 0; i < foods.length; i++) {
      let best = -1;
      for (const have of words[i]!) {
        if (!want.every((w) => have.some((h) => h === w || (w.length >= 3 && h.startsWith(w))))) continue;
        const score = (have[0] === want[0] ? 0 : 1000) + have.join(" ").length;
        if (best < 0 || score < best) best = score;
      }
      if (best >= 0) scored.push([best, { list, food: foods[i]! }]);
    }
    all.push(...scored.sort(byScore).slice(0, Math.min(limit, PER_LIST)));
  }
  return all
    .sort(byScore)
    .slice(0, limit)
    .map(([, h]) => h);
}
const byScore = (a: [number, BuiltinHit], b: [number, BuiltinHit]) =>
  a[0] - b[0] || a[1].list.order - b[1].list.order || a[1].food.name.localeCompare(b[1].food.name);

/** A food by USDA's number, from the built-in lists that are USDA's. */
export function builtinFood(id: string): BuiltinFood | undefined {
  for (const list of foodLists()) {
    if (list.follows !== "usda") continue;
    const f = load(list.key).byId.get(id);
    if (f) return f;
  }
  return undefined;
}
