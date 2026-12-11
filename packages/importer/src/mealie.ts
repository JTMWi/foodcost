import { pageText, safeGet, type Fetched } from "./fetch.ts";
import { cleanBase, extractRecipe, mealieSource, type Source } from "./sources.ts";
import { asList, clean } from "./text.ts";

/** Mealie's REST API (field names checked against its published OpenAPI description). */
export interface MealieConfig {
  url: string;
  token: string;
}

function client(cfg: MealieConfig) {
  const base = cleanBase(cfg.url);
  const allowHost = new URL(base).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const get = (path: string, timeoutMs = 12_000) =>
    safeGet(base + path, { headers: { Accept: "application/json", Authorization: `Bearer ${cfg.token}` }, timeoutMs, allowHost });
  const fail = (r: Fetched, what: string): never => {
    if (r.status === 401 || r.status === 403)
      throw new Error("Mealie refused the API token. Create a new one in Mealie under your profile, API Tokens.");
    if (r.status === 404) throw new Error(`${what} wasn't found on that Mealie server.`);
    throw new Error(`Mealie answered with an error (HTTP ${r.status}).`);
  };
  return { base, get, fail };
}

/** Checks the address and the token. */
export async function mealieAbout(cfg: MealieConfig): Promise<{ version: string; user: string }> {
  const c = client(cfg);
  const about = await c.get("/api/app/about", 8000);
  if (about.status !== 200 || !about.json)
    throw new Error(
      about.status === 404
        ? "That address doesn't look like a Mealie server."
        : `The server answered with an error (HTTP ${about.status}).`,
    );
  const version = String((about.json as { version?: string }).version ?? "");
  const me = await c.get("/api/users/self", 8000);
  if (me.status === 401 || me.status === 403) throw new Error(`Mealie ${version} is reachable but refused the API token.`);
  if (me.status !== 200 || !me.json) throw new Error(`Mealie is reachable but checking the token failed (HTTP ${me.status}).`);
  const u = me.json as { username?: string; fullName?: string; email?: string };
  return { version, user: String(u.username || u.fullName || u.email || "") };
}

export interface MealieListItem {
  id: string;
  slug: string;
  name: string;
  tags: string[];
}

export async function mealieList(cfg: MealieConfig): Promise<MealieListItem[]> {
  const c = client(cfg);
  const items: MealieListItem[] = [];
  for (let page = 1; page <= 30; page++) {
    const r = await c.get(`/api/recipes?page=${page}&perPage=100&orderBy=name&orderDirection=asc`);
    if (r.status !== 200 || !r.json) c.fail(r, "The recipe list");
    const j = r.json as { items?: unknown[]; total_pages?: number; totalPages?: number };
    for (const x of asList(j.items) as { id?: string; slug?: string; name?: string; tags?: { name?: string }[] }[]) {
      if (x?.slug)
        items.push({
          id: String(x.id || x.slug),
          slug: String(x.slug),
          name: clean(x.name, 160),
          tags: asList(x.tags)
            .map((t) => clean(t?.name, 40))
            .filter(Boolean)
            .slice(0, 6),
        });
    }
    if (!Array.isArray(j.items) || page >= Number(j.total_pages || j.totalPages || 1)) break;
  }
  return items;
}

export type SourceRef = { type: "url" | "mealie"; ref: string; url: string };

/** One recipe from Mealie, by slug. */
export async function mealieRecipe(cfg: MealieConfig, slug: string): Promise<{ source: Source; ref: SourceRef }> {
  const c = client(cfg);
  const r = await c.get(`/api/recipes/${encodeURIComponent(slug)}`);
  if (r.status !== 200 || !r.json) c.fail(r, `Recipe ${slug}`);
  const j = r.json as Record<string, unknown>;
  return {
    source: mealieSource(j),
    ref: { type: "mealie", ref: String(j.id || slug), url: `${c.base}/g/home/r/${String(j.slug || slug)}` },
  };
}

/** One recipe from a web page. */
export async function pageRecipe(url: string): Promise<{ source: Source; ref: SourceRef }> {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error("That isn't a valid web address.");
  }
  const r = await safeGet(u.toString(), { headers: { Accept: "text/html,application/xhtml+xml" }, timeoutMs: 15_000 });
  if (r.status === 403 || r.status === 429)
    throw new Error(`The site refused the request (HTTP ${r.status}). Some sites block automatic readers.`);
  if (r.status !== 200) throw new Error(`The page answered with an error (HTTP ${r.status}).`);
  const source = extractRecipe(pageText(r), u.toString());
  if (!source)
    throw new Error(
      "No recipe data found on that page. Most recipe sites include it; this one doesn't, or builds the page in the browser.",
    );
  if (!source.ingredients.length) throw new Error("The page has a recipe but no ingredient list.");
  return { source, ref: { type: "url", ref: u.toString(), url: u.toString() } };
}
