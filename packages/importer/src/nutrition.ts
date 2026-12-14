import type { CompanyScope, Sealer } from "@foodcost/db";
import { hasNutrition, UNITS, type Nutrition } from "@foodcost/costing";
import { InputError } from "@foodcost/kitchen";
import { safeGet } from "./fetch.ts";
import { clean } from "./text.ts";
import { builtinFood, foodLists, searchBuiltin, type BuiltinHit, type FoodListAbout } from "./builtin-foods.ts";

/**
 * Nutrition lookups in USDA FoodData Central and Open Food Facts, ported
 * from legacy/nutrition.js. They run on the server: the phone's CSP allows
 * no other hosts, and the USDA key stays secret (sealed in the database, or
 * USDA_API_KEY; without either the shared DEMO_KEY, about 30 searches an
 * hour). Values are per 100 g.
 */
const BASE = () => ({
  usda: (process.env.USDA_BASE || "https://api.nal.usda.gov").replace(/\/+$/, ""),
  off: (process.env.OFF_SEARCH_BASE || "https://search.openfoodfacts.org").replace(/\/+$/, ""),
});
const num = (v: unknown) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? n : null;
};
const r2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);
const compact = (o: Record<string, number | null>): Nutrition =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)) as Nutrition;

export interface FoodHit {
  /** "usda", "off", or the key of a built-in list that is not USDA's. */
  source: string;
  /** For a built-in list: the few words that name it on screen and on the saved ingredient. */
  sourceName?: string;
  id: string;
  name: string;
  brand: string;
  type: string;
  nutrition: Nutrition;
  note?: string;
}

/* USDA nutrient numbers: 208 energy kcal (957/958 Atwater), 268 kJ, 203 protein, 204 fat, 205 carbohydrate, 291 fibre, 269 sugars, 606 saturates, 307 sodium (mg). */
export function usdaValues(list: unknown): Nutrition {
  const by: Record<string, number> = {};
  for (const n of (Array.isArray(list) ? list : []) as {
    nutrientNumber?: unknown;
    nutrient?: { number?: unknown };
    value?: unknown;
    amount?: unknown;
  }[]) {
    const code = String(n?.nutrientNumber ?? n?.nutrient?.number ?? "");
    const v = num(n?.value ?? n?.amount);
    if (code && v != null && !(code in by)) by[code] = v;
  }
  const pick = (...codes: string[]) => {
    for (const c of codes) if (c in by) return by[c]!;
    return null;
  };
  let kcal = pick("208", "957", "958");
  if (kcal == null && "268" in by) kcal = by["268"]! / 4.184;
  const sodium = pick("307");
  return compact({
    energyKcal: r2(kcal),
    fat: r2(pick("204")),
    saturates: r2(pick("606")),
    carbohydrate: r2(pick("205")),
    sugars: r2(pick("269", "269.3")),
    fibre: r2(pick("291")),
    protein: r2(pick("203")),
    salt: r2(sodium == null ? null : (sodium * 2.5) / 1000),
  });
}

export function offValues(n: unknown): Nutrition {
  const o = (n && typeof n === "object" ? n : {}) as Record<string, unknown>;
  const g = (k: string) => num(o[`${k}_100g`]);
  let kcal = g("energy-kcal");
  if (kcal == null && g("energy") != null) kcal = g("energy")! / 4.184;
  let salt = g("salt");
  if (salt == null && g("sodium") != null) salt = g("sodium")! * 2.5;
  return compact({
    energyKcal: r2(kcal),
    fat: r2(g("fat")),
    saturates: r2(g("saturated-fat")),
    carbohydrate: r2(g("carbohydrates")),
    sugars: r2(g("sugars")),
    fibre: r2(g("fiber")),
    protein: r2(g("proteins")),
    salt: r2(salt),
  });
}

export async function usdaSearch(q: string, o: { key: string; limit: number; branded?: boolean }): Promise<FoodHit[]> {
  const types = o.branded ? "Foundation,SR Legacy,Branded" : "Foundation,SR Legacy";
  // The key goes in a header (api.data.gov accepts X-Api-Key), so it never appears in a URL or a log.
  const r = await safeGet(
    `${BASE().usda}/fdc/v1/foods/search?query=${encodeURIComponent(q)}&pageSize=${o.limit}&dataType=${encodeURIComponent(types)}`,
    { headers: { Accept: "application/json", "X-Api-Key": o.key }, timeoutMs: 10_000 },
  );
  if (r.status === 429) throw new Error("USDA's limit is reached. A personal key (free) raises it.");
  if (r.status === 401 || r.status === 403) throw new Error("USDA refused the API key.");
  if (r.status !== 200 || !r.json) throw new Error(`USDA answered with an error (HTTP ${r.status}).`);
  const foods = ((r.json as { foods?: unknown[] }).foods ?? []) as {
    fdcId?: unknown;
    description?: unknown;
    brandOwner?: unknown;
    brandName?: unknown;
    dataType?: unknown;
    foodNutrients?: unknown;
  }[];
  return foods
    .map((f): FoodHit => ({
      source: "usda",
      id: String(f.fdcId ?? ""),
      name: clean(f.description, 200),
      brand: clean(f.brandOwner || f.brandName, 80),
      type: clean(f.dataType, 40),
      nutrition: usdaValues(f.foodNutrients),
    }))
    .filter((x) => x.name && hasNutrition(x.nutrition));
}

const VOL_ML: Record<string, number> = {
  cup: UNITS.cup.factor,
  tbsp: UNITS.tbsp.factor,
  tablespoon: UNITS.tbsp.factor,
  tsp: UNITS.tsp.factor,
  teaspoon: UNITS.tsp.factor,
  "fl oz": UNITS["fl oz"].factor,
  ml: 1,
  milliliter: 1,
  l: UNITS.l.factor,
  liter: UNITS.l.factor,
  pint: UNITS.pt.factor,
  quart: UNITS.qt.factor,
};

/** Grams per ml and per piece from the portions USDA lists for one food (API `foodPortions`, or the same rows from the download). */
export function portionWeights(portions: unknown[]): { gramsPerMl: number | null; gramsPerPiece: number | null } {
  let gml: number | null = null;
  let ge: number | null = null;
  for (const p of portions as {
    gramWeight?: unknown;
    amount?: unknown;
    measureUnit?: { name?: unknown; abbreviation?: unknown };
    modifier?: unknown;
  }[]) {
    const gw = num(p.gramWeight);
    const amt = num(p.amount) || 1;
    if (!(gw != null && gw > 0)) continue;
    const unit = clean(p.measureUnit?.name || p.measureUnit?.abbreviation, 200).toLowerCase();
    const mod = clean(p.modifier, 200).toLowerCase();
    const vol = VOL_ML[unit] ?? VOL_ML[(/^(fl oz|tablespoon|teaspoon|cup|tbsp|tsp|ml)/.exec(mod) ?? [])[1] ?? ""];
    // "1 oz" or "1 lb" says what an ounce weighs, not what a piece of the food weighs.
    if (!vol && /^(oz|ounces?|lbs?|pounds?|g|grams?|kg)\b/.test(mod)) continue;
    if (vol && gml == null) gml = gw / (amt * vol);
    else if (
      !vol &&
      ge == null &&
      (/^(each|piece|undetermined|unit)?$/.test(unit) || /(small|medium|large|each|piece|slice|clove)/.test(mod))
    )
      ge = r2(gw / amt);
  }
  if (gml != null) gml = Math.round(gml * 1000) / 1000;
  return { gramsPerMl: gml, gramsPerPiece: ge };
}

/** Grams per ml and per piece for a food of the built-in list, or null when the number is not in it. */
export function builtinDetail(id: string): { gramsPerMl: number | null; gramsPerPiece: number | null; note: string } | null {
  const f = builtinFood(id);
  if (!f) return null;
  return {
    gramsPerMl: f.gramsPerMl,
    gramsPerPiece: f.gramsPerPiece,
    note: [f.gramsPerMl != null ? `${f.gramsPerMl} g per ml` : "", f.gramsPerPiece != null ? `${f.gramsPerPiece} g per piece` : ""]
      .filter(Boolean)
      .join(", "),
  };
}

/** Grams per ml and per piece, from the portions USDA lists for a food. */
export async function usdaDetail(
  id: string,
  o: { key: string },
): Promise<{ gramsPerMl: number | null; gramsPerPiece: number | null; note: string }> {
  if (!/^\d{1,12}$/.test(id)) throw new InputError("That isn't a USDA food number.", "id");
  const r = await safeGet(`${BASE().usda}/fdc/v1/food/${id}`, {
    headers: { Accept: "application/json", "X-Api-Key": o.key },
    timeoutMs: 10_000,
  });
  if (r.status !== 200 || !r.json) throw new Error(`Couldn't read the food from USDA (HTTP ${r.status}).`);
  const { gramsPerMl: gml, gramsPerPiece: ge } = portionWeights((r.json as { foodPortions?: unknown[] }).foodPortions ?? []);
  return {
    gramsPerMl: gml,
    gramsPerPiece: ge,
    note: [gml != null ? `${gml} g per ml` : "", ge != null ? `${ge} g per piece` : ""].filter(Boolean).join(", "),
  };
}

/** Open Food Facts' own text search ("search-a-licious"); the older cgi/search.pl is closed to anonymous callers. */
export async function offSearch(q: string, o: { limit: number }): Promise<FoodHit[]> {
  const r = await safeGet(
    `${BASE().off}/search?q=${encodeURIComponent(q)}&page_size=${o.limit}&fields=code,product_name,generic_name,brands,nutriments,quantity`,
    { headers: { Accept: "application/json" }, timeoutMs: 12_000 },
  );
  if (r.status === 429) throw new Error("Open Food Facts is busy. Try again in a moment.");
  if (r.status !== 200 || !r.json) throw new Error(`Open Food Facts answered with an error (HTTP ${r.status}).`);
  const hits = ((r.json as { hits?: unknown[] }).hits ?? []) as {
    code?: unknown;
    product_name?: unknown;
    generic_name?: unknown;
    brands?: unknown;
    nutriments?: unknown;
    quantity?: unknown;
  }[];
  return hits
    .map((p): FoodHit => {
      const liquid = /\b\d+([.,]\d+)?\s*(ml|cl|l)\b/i.test(String(p.quantity ?? ""));
      const brand = (Array.isArray(p.brands) ? p.brands[0] : String(p.brands ?? "").split(",")[0]) ?? "";
      const nutrition = offValues(p.nutriments);
      return {
        source: "off",
        id: String(p.code ?? ""),
        name: clean(p.product_name || p.generic_name, 200),
        brand: clean(String(brand).replace(/^[a-z]{2}:/, ""), 80),
        type: "Packaged product",
        nutrition: liquid ? { ...nutrition, gramsPerMl: 1 } : nutrition,
        ...(liquid ? { note: "A liquid: per 100 ml, taken as 100 g (1 g per ml)." } : {}),
      };
    })
    .filter((x) => x.name && hasNutrition(x.nutrition));
}

/* ---------- settings per company ---------- */
const KEY = "nutrition.lookups";
const sealContext = (companyId: string) => `company_settings.value:${companyId}:${KEY}`;
/** A built-in list as the settings screen shows it: what it is, its credit and licence, and whether this business uses it. */
export type ListSetting = Pick<FoodListAbout, "key" | "name" | "credit" | "licence" | "url" | "published" | "foods" | "follows"> & {
  enabled: boolean;
};
export interface NutritionSettings {
  usda: { enabled: boolean; keySet: boolean; usingDemoKey: boolean };
  off: { enabled: boolean };
  lists: ListSetting[];
}
export interface NutritionConfig {
  usda: { enabled: boolean; key: string };
  off: { enabled: boolean };
  /** Built-in lists this business switched off, by key. A list that is USDA's follows `usda.enabled` instead. */
  listsOff?: string[];
}
const listOn = (cfg: Pick<NutritionConfig, "usda" | "listsOff">, l: FoodListAbout) =>
  l.follows === "usda" ? cfg.usda.enabled : !(cfg.listsOff ?? []).includes(l.key);

interface Raw {
  usda: { enabled: boolean; key: string };
  off: { enabled: boolean };
  listsOff: string[];
}
async function readRaw(scope: CompanyScope): Promise<Raw> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", KEY).executeTakeFirst();
  let v: { usda?: { enabled?: unknown; key?: unknown }; off?: { enabled?: unknown }; listsOff?: unknown } = {};
  try {
    v = row ? JSON.parse(row.value) : {};
  } catch {
    /* defaults */
  }
  return {
    usda: { enabled: v.usda?.enabled !== false, key: typeof v.usda?.key === "string" ? v.usda.key : "" },
    off: { enabled: v.off?.enabled !== false },
    // Only "off" is kept, so a list added by an update is on, and the name of a list that was taken out of the app does no harm.
    listsOff: Array.isArray(v.listsOff) ? v.listsOff.filter((k): k is string => typeof k === "string").slice(0, 50) : [],
  };
}

export async function getNutritionSettings(scope: CompanyScope): Promise<NutritionSettings> {
  const s = await readRaw(scope);
  const keySet = !!s.usda.key || !!process.env.USDA_API_KEY?.trim();
  return {
    usda: { enabled: s.usda.enabled, keySet, usingDemoKey: !keySet },
    off: { enabled: s.off.enabled },
    lists: foodLists().map((l) => ({
      key: l.key,
      name: l.name,
      credit: l.credit,
      licence: l.licence,
      url: l.url,
      published: l.published,
      foods: l.foods,
      follows: l.follows,
      enabled: listOn(s, l),
    })),
  };
}

/** `usda.key`: undefined keeps the saved one, "" removes it. `lists`: built-in lists by key, true to use one; a list not named stays as it is. */
export async function setNutritionSettings(
  scope: CompanyScope,
  sealer: Sealer | null,
  input: { usda?: { enabled?: boolean; key?: string }; off?: { enabled?: boolean }; lists?: Record<string, boolean> | null },
): Promise<NutritionSettings> {
  const s = await readRaw(scope);
  if (input.lists) {
    const off = new Set(s.listsOff);
    for (const l of foodLists()) {
      const want = input.lists[l.key];
      if (want === undefined || l.follows) continue;
      if (want === true) off.delete(l.key);
      else off.add(l.key);
    }
    s.listsOff = [...off].sort();
  }
  if (input.usda?.enabled !== undefined) s.usda.enabled = input.usda.enabled === true;
  if (input.off?.enabled !== undefined) s.off.enabled = input.off.enabled === true;
  if (input.usda?.key !== undefined) {
    const k = String(input.usda.key ?? "").trim();
    if (!/^[A-Za-z0-9_-]{0,80}$/.test(k)) throw new InputError("A USDA key has only letters, digits, dashes and underscores.", "usda.key");
    if (k && !sealer)
      throw new InputError(
        "The server has no FOODCOST_SEAL_KEY, so it can't store the key safely. Ask whoever runs the server to set it, or set USDA_API_KEY.",
        "usda.key",
      );
    s.usda.key = k ? sealer!.seal(k, sealContext(scope.companyId)) : "";
  }
  const v = JSON.stringify(s);
  const now = Date.now();
  await scope
    .insertInto("company_settings", { key: KEY, value: v, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: v, updated_at: now }))
    .execute();
  return getNutritionSettings(scope);
}

/** Read inside the company transaction; the lookups themselves run after it. */
export async function nutritionConfig(scope: CompanyScope, sealer: Sealer | null): Promise<NutritionConfig> {
  const s = await readRaw(scope);
  const saved = s.usda.key && sealer ? sealer.open(s.usda.key, sealContext(scope.companyId)) : "";
  return {
    usda: { enabled: s.usda.enabled, key: saved || process.env.USDA_API_KEY?.trim() || "DEMO_KEY" },
    off: s.off,
    listsOff: s.listsOff,
  };
}

/**
 * A food of a built-in list as a search result. A USDA list answers as USDA (its weights come from the detail route, like a live
 * result); any other list names itself and brings what it knows about the food's weight along.
 */
const builtinHit = ({ list, food: f }: BuiltinHit): FoodHit => ({
  source: list.follows ?? list.key,
  ...(list.follows ? {} : { sourceName: list.short }),
  id: f.id,
  name: f.name,
  brand: "",
  type: list.type,
  nutrition: list.follows ? f.nutrition : { ...f.nutrition, ...(f.gramsPerMl ? { gramsPerMl: f.gramsPerMl } : {}) },
  note: [`From a list built into the app (${list.name}): no internet needed.`, list.note].filter(Boolean).join(" "),
});

/** Searches the databases that are switched on; one failing doesn't hide the other's results. */
export async function searchNutrition(
  cfg: NutritionConfig,
  q: string,
  opts: { source?: "all" | "usda" | "off"; branded?: boolean } = {},
): Promise<{ data: FoodHit[]; errors: { source: string; error: string }[] }> {
  const text = String(q ?? "").trim();
  if (text.length < 2) throw new InputError("Type at least 2 letters.", "q");
  if (text.length > 100) throw new InputError("Keep the search under 100 letters.", "q");
  const source = opts.source ?? "all";
  const jobs: ["usda" | "off", () => Promise<FoodHit[]>][] = [];
  if ((source === "all" || source === "usda") && cfg.usda.enabled)
    jobs.push(["usda", () => usdaSearch(text, { key: cfg.usda.key, limit: 12, branded: !!opts.branded })]);
  if ((source === "all" || source === "off") && cfg.off.enabled) jobs.push(["off", () => offSearch(text, { limit: 12 })]);
  // The built-in lists need no key and no network, and show first. USDA's own answer with USDA's switch, the others with their own
  // (and only when every database is asked). A live hit for a food that a built-in list already gave is dropped.
  const usdaAsked = jobs.some(([s]) => s === "usda");
  const inUse = (l: FoodListAbout) => listOn(cfg, l) && (l.follows === "usda" ? usdaAsked : source === "all");
  if (!jobs.length && !foodLists().some(inUse)) throw new InputError("Every nutrition database is switched off in the settings.", "source");
  const res = await Promise.allSettled(jobs.map(([, fn]) => fn()));
  const built = searchBuiltin(text, 12, inUse).map(builtinHit);
  const data: FoodHit[] = [...built];
  const errors: { source: string; error: string }[] = [];
  res.forEach((r, i) => {
    if (r.status === "fulfilled") data.push(...r.value.filter((h) => !(h.source === "usda" && built.some((b) => b.id === h.id))));
    else errors.push({ source: jobs[i]![0], error: String((r.reason as Error)?.message ?? r.reason).slice(0, 200) });
  });
  return { data, errors };
}

/** Tries one search, with an unsaved key if given, so a person can check before saving. */
export async function testNutritionSource(
  cfg: NutritionConfig,
  source: "usda" | "off",
  key?: string,
): Promise<{ ok: boolean; ms: number; results?: number; note?: string; error?: string }> {
  const k = key !== undefined && key.trim() ? key.trim() : cfg.usda.key;
  if (source === "usda" && !/^[A-Za-z0-9_-]{1,80}$/.test(k))
    throw new InputError("A USDA key has only letters, digits, dashes and underscores.", "key");
  const t0 = Date.now();
  try {
    const r = source === "usda" ? await usdaSearch("apple", { key: k, limit: 1 }) : await offSearch("apple", { limit: 1 });
    return {
      ok: true,
      ms: Date.now() - t0,
      results: r.length,
      ...(source === "usda" && k === "DEMO_KEY" ? { note: "Using the shared DEMO_KEY, which allows only about 30 searches an hour." } : {}),
    };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: (e as Error).message.slice(0, 300) };
  }
}

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));

/**
 * Best guess of per-100 g values for an ingredient name: USDA first (generic
 * foods), then Open Food Facts. Every word of the name must appear in the
 * match. Used after an import for the ingredients it created; the person
 * sees which food it came from.
 */
export async function guessNutrition(
  cfg: NutritionConfig,
  name: string,
): Promise<{ from: string; database: string; nutrition: Nutrition } | null> {
  const want = words(name).filter((w) => w.length > 1);
  if (!want.length) return null;
  const pick = (list: FoodHit[]) =>
    list
      .filter((f) => {
        const d = words(`${f.name} ${f.brand}`);
        return want.every((t) => d.includes(t));
      })
      .slice(0, 5)
      .sort((x, y) => x.name.length - y.name.length)[0];
  if (cfg.usda.enabled) {
    try {
      const f = pick(await usdaSearch(name, { key: cfg.usda.key, limit: 15 }));
      if (f) {
        const det = await usdaDetail(f.id, { key: cfg.usda.key }).catch(() => ({ gramsPerMl: null, gramsPerPiece: null }));
        return {
          from: f.name,
          database: "USDA",
          nutrition: {
            ...f.nutrition,
            ...(det.gramsPerMl ? { gramsPerMl: det.gramsPerMl } : {}),
            ...(det.gramsPerPiece ? { gramsPerPiece: det.gramsPerPiece } : {}),
            source: { name: f.name, database: "usda", id: f.id },
          },
        };
      }
    } catch {
      /* try Open Food Facts */
    }
  }
  if (cfg.off.enabled) {
    try {
      const f = pick(await offSearch(name, { limit: 15 }));
      if (f)
        return {
          from: f.name,
          database: "Open Food Facts",
          nutrition: { ...f.nutrition, source: { name: f.name, database: "off", id: f.id } },
        };
    } catch {
      /* none */
    }
  }
  // Last: the built-in lists, which work when both services are off, down or out of requests.
  const hit = searchBuiltin(name, 20, (l) => listOn(cfg, l)).find(({ food }) =>
    [food.name, ...(food.alt ?? [])].some((n) => {
      const d = words(n);
      return want.every((t) => d.includes(t));
    }),
  );
  if (hit) {
    const { list, food: f } = hit;
    return {
      from: f.name,
      database: list.short,
      nutrition: {
        ...f.nutrition,
        ...(f.gramsPerMl ? { gramsPerMl: f.gramsPerMl } : {}),
        ...(f.gramsPerPiece ? { gramsPerPiece: f.gramsPerPiece } : {}),
        source: { name: f.name, database: list.follows ?? list.short, id: f.id },
      },
    };
  }
  return null;
}
