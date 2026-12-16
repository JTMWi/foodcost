import { withCompany, type CompanyScope, type Db } from "@foodcost/db";
import { ALLERGENS, DIETS, type Allergen, type Diet } from "@foodcost/costing";
import { getAllergenDisplay, listBarcodes } from "@foodcost/kitchen";
import { safeGet } from "./fetch.ts";
import { lookupExtract } from "./off-extract.ts";

/**
 * Allergen suggestions from Open Food Facts by barcode (ADR 0028, phase 3). A suggestion is never a fact about the
 * business's own ingredient: a person looks at it, accepts it or not, and saves it themselves. An empty answer is
 * "no allergens listed there", never "none": most products in the database have no allergen entry at all.
 * The record is kept (`food_lookups`) so a lookup still works when the service is down or limited, and so a changed record can be seen.
 * The service is asked outside any company transaction; the cache and the re-check mark are written inside one.
 */
const OFF_BASE = () => (process.env.OFF_BASE || "https://world.openfoodfacts.org").replace(/\/+$/, "");
/** A kept answer is fresh for this long (30 days) before the service is asked again. */
export const FRESH_MS = 30 * 86_400_000;

/** Open Food Facts' own names for the 14 (its tags are "en:" plus these). Anything else is listed apart, never guessed. */
const OFF_TAGS: Record<string, Allergen> = {
  "en:gluten": "gluten",
  "en:crustaceans": "crustaceans",
  "en:eggs": "eggs",
  "en:fish": "fish",
  "en:peanuts": "peanuts",
  "en:soybeans": "soy",
  "en:milk": "milk",
  "en:nuts": "nuts",
  "en:celery": "celery",
  "en:mustard": "mustard",
  "en:sesame-seeds": "sesame",
  "en:sulphur-dioxide-and-sulphites": "sulphites",
  "en:lupin": "lupin",
  "en:molluscs": "molluscs",
};

export interface AllergenSuggestion {
  source: "off";
  code: string;
  /** What to write under "where it came from" when this is accepted. */
  label: string;
  found: boolean;
  name: string | null;
  contains: Allergen[];
  mayContain: Allergen[];
  /** Only what the record says positively. */
  diet: Diet[];
  /** True when the record has any allergen or trace entry. False: nobody filled it in, which says nothing about the product. */
  listed: boolean;
  /** Tags that are not one of the 14, as the record has them. */
  unmapped: string[];
  fetchedAt: number;
  /** The service could not be reached, so this is the older kept answer. */
  stale?: boolean;
}

const tags = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** What a product record says, as a suggestion. `product` is the `product` object of the service's answer. */
export function suggestionFrom(code: string, product: Record<string, unknown> | null, now: number): AllergenSuggestion {
  const base = { source: "off" as const, code, label: `Open Food Facts ${code}`, fetchedAt: now };
  if (!product) return { ...base, found: false, name: null, contains: [], mayContain: [], diet: [], listed: false, unmapped: [] };
  const own = tags(product.allergens_tags);
  const traces = tags(product.traces_tags);
  const pick = (list: string[]) => ALLERGENS.filter((k) => list.some((t) => OFF_TAGS[t] === k));
  const contains = pick(own);
  const analysis = tags(product.ingredients_analysis_tags);
  const vegan = analysis.includes("en:vegan");
  const diet: Diet[] = vegan ? ["vegetarian", "vegan"] : analysis.includes("en:vegetarian") ? ["vegetarian"] : [];
  return {
    ...base,
    found: true,
    name: typeof product.product_name === "string" && product.product_name ? product.product_name : null,
    contains,
    mayContain: pick(traces).filter((k) => !contains.includes(k)),
    diet: DIETS.filter((d) => diet.includes(d)),
    listed: own.length + traces.length > 0,
    unmapped: [...own, ...traces].filter((t) => !OFF_TAGS[t]),
  };
}

/** Asks Open Food Facts about one code. Throws when the service cannot be reached or answers with something unexpected. */
export async function fetchOffAllergens(code: string, now = Date.now(), timeoutMs = 6000): Promise<AllergenSuggestion> {
  // The stored Belgian and French extract first, when the server keeps one; a code it lacks goes to the live service.
  const stored = lookupExtract(code);
  if (stored) return suggestionFrom(code, stored, now);
  const r = await safeGet(
    `${OFF_BASE()}/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,allergens_tags,traces_tags,ingredients_analysis_tags`,
    { headers: { Accept: "application/json" }, timeoutMs, maxBytes: 1024 * 1024 },
  );
  const j = r.json as { status?: number; product?: Record<string, unknown> } | null;
  if (r.status === 404 || j?.status === 0) return suggestionFrom(code, null, now);
  if (r.status === 429) throw new Error("Open Food Facts asked to slow down. Try again in a few minutes.");
  if (r.status !== 200 || !j?.product) throw new Error(`Open Food Facts gave an unexpected answer (HTTP ${r.status}).`);
  return suggestionFrom(code, j.product, now);
}

async function kept(scope: CompanyScope, code: string): Promise<AllergenSuggestion | null> {
  const row = await scope
    .selectFrom("food_lookups")
    .select(["payload", "fetched_at"])
    .where("source", "=", "off")
    .where("code", "=", code)
    .executeTakeFirst();
  if (!row) return null;
  try {
    return { ...(JSON.parse(row.payload) as AllergenSuggestion), fetchedAt: row.fetched_at };
  } catch {
    return null;
  }
}

/** The part of a suggestion that matters for "did the record change". */
const sameRecord = (a: AllergenSuggestion, b: AllergenSuggestion) =>
  a.found === b.found &&
  a.contains.join() === b.contains.join() &&
  a.mayContain.join() === b.mayContain.join() &&
  a.diet.join() === b.diet.join();

/**
 * Keeps a fresh answer. When the record is not the one kept before and now lists an allergen that an ingredient with this barcode
 * lacks in its saved list, that ingredient gets the re-check mark. Its list is not touched. Only a changed record counts, so a person
 * who looked and kept their list is not asked again until the source changes again. The mark is a flag derived from outside data, not an
 * edit a person would undo, so it is written directly.
 */
async function keep(scope: CompanyScope, fresh: AllergenSuggestion, before: AllergenSuggestion | null, now: number) {
  const payload = JSON.stringify(fresh);
  await scope
    .insertInto("food_lookups", { source: "off", code: fresh.code, fetched_at: now, payload })
    .onConflict((oc) => oc.columns(["company_id", "source", "code"]).doUpdateSet({ fetched_at: now, payload }))
    .execute();
  if (!before || !before.found || sameRecord(before, fresh) || !fresh.found) return;
  const rows = await scope
    .selectFrom("barcodes")
    .innerJoin("ingredients", "ingredients.id", "barcodes.ingredient_id")
    .select(["ingredients.id as id", "ingredients.allergens as allergens"])
    .where("barcodes.code", "=", fresh.code)
    .where("ingredients.archived_at", "is", null)
    .where("ingredients.allergens", "is not", null)
    .execute();
  for (const r of rows) {
    const saved: string[] = JSON.parse(r.allergens!);
    if (fresh.contains.some((k) => !saved.includes(k)))
      await scope
        .updateTable("ingredients")
        .set({ allergens_recheck_at: now })
        .where("id", "=", r.id)
        .where("allergens_recheck_at", "is", null)
        .execute();
  }
}

export interface SuggestionsFor {
  /** False: the ingredient has no barcode of the shop's own kind to look up. */
  hasBarcode: boolean;
  suggestions: AllergenSuggestion[];
  /** Codes that could not be asked and had nothing kept, with the reason. */
  errors: { code: string; error: string }[];
}

/** Suggestions for one ingredient from each of its barcodes (in-store codes are skipped: no database knows them). */
export async function allergenSuggestions(
  db: Db,
  companyId: string,
  ingredientId: string,
  opts: { refresh?: boolean; now?: number; timeoutMs?: number } = {},
): Promise<SuggestionsFor> {
  const now = opts.now ?? Date.now();
  const codes = (await withCompany(db, companyId, (s) => listBarcodes(s, { ingredientId }))).filter((b) => !b.internal).map((b) => b.code);
  const out: SuggestionsFor = { hasBarcode: codes.length > 0, suggestions: [], errors: [] };
  for (const code of codes) {
    const old = await withCompany(db, companyId, (s) => kept(s, code));
    if (old && !opts.refresh && now - old.fetchedAt < FRESH_MS) {
      out.suggestions.push(old);
      continue;
    }
    try {
      const fresh = await fetchOffAllergens(code, now, opts.timeoutMs);
      await withCompany(db, companyId, (s) => keep(s, fresh, old, now));
      out.suggestions.push(fresh);
    } catch (e) {
      if (old) out.suggestions.push({ ...old, stale: true });
      else out.errors.push({ code, error: String((e as Error).message ?? e).slice(0, 200) });
    }
  }
  return out;
}

export interface RefreshResult {
  /** Records asked for. */
  asked: number;
  /** Ingredients that now carry the re-check mark because of it. */
  marked: number;
  /** Records the service could not give; the kept answer stays. */
  failed: number;
}

/**
 * The scheduled look at the records behind a business's checked ingredients (ADR 0028): barcodes of ingredients that have a saved
 * allergen list and whose kept record is missing or older than 30 days, oldest first, at most `limit` per run and a pause between
 * two questions so the service is never hurried. It does what "Look again" does and nothing more: a changed record that lists an
 * allergen the saved list lacks puts the re-check mark on the ingredient; no list is ever changed, and nothing is told to guests.
 * Stops at once when the service asks to slow down. Run it only for a business with the allergen display on (`refreshAllAllergens`).
 */
export async function refreshAllergenRecords(
  db: Db,
  companyId: string,
  opts: { now?: number; limit?: number; pauseMs?: number; timeoutMs?: number } = {},
): Promise<RefreshResult> {
  const now = opts.now ?? Date.now();
  const limit = opts.limit ?? 25;
  const out: RefreshResult = { asked: 0, marked: 0, failed: 0 };
  const due = await withCompany(db, companyId, async (s) => {
    const rows = await s
      .selectFrom("barcodes")
      .innerJoin("ingredients", "ingredients.id", "barcodes.ingredient_id")
      .select("barcodes.code as code")
      .where("barcodes.internal", "=", 0)
      .where("ingredients.archived_at", "is", null)
      .where("ingredients.allergens", "is not", null)
      .execute();
    const seen = new Map(
      (await s.selectFrom("food_lookups").select(["code", "fetched_at"]).where("source", "=", "off").execute()).map((r) => [
        r.code,
        r.fetched_at,
      ]),
    );
    return [...new Set(rows.map((r) => r.code))]
      .map((code) => ({ code, at: seen.get(code) ?? 0 }))
      .filter((r) => now - r.at >= FRESH_MS)
      .sort((a, b) => a.at - b.at || a.code.localeCompare(b.code))
      .slice(0, limit);
  });
  for (const { code } of due) {
    if (out.asked && opts.pauseMs) await new Promise((r) => setTimeout(r, opts.pauseMs));
    out.asked++;
    try {
      const old = await withCompany(db, companyId, (s) => kept(s, code));
      const fresh = await fetchOffAllergens(code, now, opts.timeoutMs);
      await withCompany(db, companyId, (s) => keep(s, fresh, old, now));
    } catch (e) {
      out.failed++;
      if (/slow down/.test(String((e as Error).message))) break;
    }
  }
  if (out.asked)
    out.marked = (
      await withCompany(db, companyId, (s) => s.selectFrom("ingredients").select("id").where("allergens_recheck_at", "=", now).execute())
    ).length;
  return out;
}

/** The scheduled look for every business that has the allergen display on. A business that has it off is never asked about. */
export async function refreshAllAllergens(
  db: Db,
  opts: { now?: number; limit?: number; pauseMs?: number; timeoutMs?: number } = {},
): Promise<Record<string, RefreshResult>> {
  const result: Record<string, RefreshResult> = {};
  for (const { id } of await db.kysely.selectFrom("companies").select("id").execute()) {
    if (!(await withCompany(db, id, (s) => getAllergenDisplay(s)))) continue;
    result[id] = await refreshAllergenRecords(db, id, opts);
  }
  return result;
}
