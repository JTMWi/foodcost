import type { ChangeContext, CompanyScope, Sealer } from "@foodcost/db";
import { cleanNutrition, isUnit } from "@foodcost/costing";
import { createIngredient, InputError, nameKey, saveRecipe, type LineInput } from "@foodcost/kitchen";
import type { MealieConfig, SourceRef } from "./mealie.ts";
import type { Named } from "./match.ts";
import { cleanBase } from "./sources.ts";
import { clean, r4 } from "./text.ts";

/**
 * What the importer keeps per company: the Mealie address and API token (the
 * token sealed, like personal data) and the matches people taught it.
 */
const MEALIE = "import.mealie";
const LEARNED = "import.learned";
const sealContext = (companyId: string) => `company_settings.value:${companyId}:${MEALIE}`;

async function read(scope: CompanyScope, key: string): Promise<Record<string, unknown> | null> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", key).executeTakeFirst();
  if (!row) return null;
  try {
    return JSON.parse(row.value) as Record<string, unknown>;
  } catch {
    return null;
  }
}
async function write(scope: CompanyScope, key: string, value: unknown, now = Date.now()) {
  const v = JSON.stringify(value);
  await scope
    .insertInto("company_settings", { key, value: v, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: v, updated_at: now }))
    .execute();
}

export interface ImportSettings {
  mealie: { url: string; tokenSet: boolean; configured: boolean };
  learned: number;
}

export async function getImportSettings(scope: CompanyScope): Promise<ImportSettings> {
  const m = await read(scope, MEALIE);
  const learned = await read(scope, LEARNED);
  const url = typeof m?.url === "string" ? m.url : "";
  const tokenSet = typeof m?.token === "string" && m.token !== "";
  return { mealie: { url, tokenSet, configured: !!url && tokenSet }, learned: learned ? Object.keys(learned).length : 0 };
}

/** `token`: undefined keeps the saved one, "" removes it. */
export async function setMealieSettings(
  scope: CompanyScope,
  sealer: Sealer | null,
  input: { url?: string | null; token?: string | null },
): Promise<ImportSettings> {
  const m = (await read(scope, MEALIE)) ?? {};
  const next: Record<string, unknown> = { url: m.url ?? "", token: m.token ?? "" };
  if (input.url !== undefined) {
    const u = String(input.url ?? "").trim();
    try {
      next.url = u ? cleanBase(u) : "";
    } catch (e) {
      throw new InputError((e as Error).message, "url");
    }
  }
  // A saved token must not follow a changed address: an admin could point it at their own server and read it there.
  const newToken = input.token !== undefined && String(input.token ?? "").trim() !== "";
  if (input.url !== undefined && next.url !== (m.url ?? "") && next.url !== "" && m.token && !newToken)
    throw new InputError("Enter the password or key for the new address.", "token");
  if (input.token !== undefined) {
    const t = String(input.token ?? "").trim();
    if (t.length > 4000 || /\s/.test(t)) throw new InputError("That doesn't look like an API token.", "token");
    if (t && !sealer)
      throw new InputError(
        "The server has no FOODCOST_SEAL_KEY, so it can't store the token safely. Ask whoever runs the server to set it.",
        "token",
      );
    next.token = t ? sealer!.seal(t, sealContext(scope.companyId)) : "";
  }
  await write(scope, MEALIE, next);
  return getImportSettings(scope);
}

/** The saved address and the opened token, or null when either is missing. */
export async function mealieConfig(scope: CompanyScope, sealer: Sealer | null): Promise<MealieConfig | null> {
  const m = await read(scope, MEALIE);
  if (!m || typeof m.url !== "string" || !m.url || typeof m.token !== "string" || !m.token || !sealer) return null;
  return { url: m.url, token: sealer.open(m.token, sealContext(scope.companyId)) };
}

export async function forgetLearned(scope: CompanyScope): Promise<number> {
  const n = (await getImportSettings(scope)).learned;
  await write(scope, LEARNED, {});
  return n;
}

/** What drafts are matched against: the price list, learned matches, and recipes already imported (by source ref). */
export async function importContext(
  scope: CompanyScope,
): Promise<{ names: Named[]; learned: Record<string, string>; imported: Map<string, string> }> {
  const ingredients = await scope
    .selectFrom("ingredients")
    .select(["id", "name"])
    .where("archived_at", "is", null)
    .where("kind", "!=", "prep")
    .execute();
  const groups = await scope.selectFrom("ingredient_groups").select(["id", "name"]).execute();
  const recipes = await scope.selectFrom("recipes").select(["name", "source"]).where("source", "is not", null).execute();
  const imported = new Map<string, string>();
  for (const r of recipes) {
    try {
      const s = JSON.parse(r.source!) as { ref?: string };
      if (s.ref) imported.set(s.ref, r.name);
    } catch {
      /* skip */
    }
  }
  return {
    names: [
      ...ingredients.map((i) => ({ id: i.id, name: i.name, kind: "ingredient" as const })),
      ...groups.map((g) => ({ id: g.id, name: g.name, kind: "group" as const })),
    ],
    learned: ((await read(scope, LEARNED)) ?? {}) as Record<string, string>,
    imported,
  };
}

/** A checked draft, as the person sends it back. */
export interface CommitDraft {
  source: SourceRef;
  name: string;
  servings: number;
  lines: {
    text?: string;
    qty: number;
    unit: string;
    use: { id: string; kind: "ingredient" | "group" } | null;
    newName?: string;
    from?: string;
  }[];
  steps?: string[];
  /** Minutes the person kept or typed for each step (same order as `steps`): hands-on work and waiting afterwards. */
  stepTimes?: ({ handsOnMin?: unknown; restMin?: unknown } | null)[];
  nutrition?: unknown;
  /** The picture chosen in the preview (an image id the preview stored), or none. */
  imageId?: string | null;
}

/**
 * Saves checked drafts as recipes, adding the new ingredients they need, all
 * in one change batch (one undo takes the whole import back). Lines without
 * an amount can't be costed, so they are listed in a last step instead.
 */
export async function commitImport(scope: CompanyScope, ctx: ChangeContext, drafts: CommitDraft[]) {
  if (!Array.isArray(drafts) || drafts.length < 1 || drafts.length > 25)
    throw new InputError("Import 1 to 25 recipes at a time.", "drafts");
  const learned = ((await read(scope, LEARNED)) ?? {}) as Record<string, string>;
  const created: { id: string; name: string }[] = [];
  const newIngredients: string[] = [];
  const createdIngredients: { id: string; name: string }[] = [];
  const byKey = new Map((await scope.selectFrom("ingredients").select(["id", "name_key"]).execute()).map((i) => [i.name_key, i.id]));
  for (const [di, d] of drafts.entries()) {
    const field = `drafts.${di}`;
    if (!d || typeof d !== "object" || !d.source || !["url", "mealie"].includes(d.source.type))
      throw new InputError("A recipe in the list is not valid.", field);
    if (!Array.isArray(d.lines) || d.lines.length > 300) throw new InputError("A recipe can have at most 300 lines.", `${field}.lines`);
    const lines: LineInput[] = [];
    const withoutAmount: string[] = [];
    for (const [li, l] of d.lines.entries()) {
      const lf = `${field}.lines.${li}`;
      const qty = Number(l.qty);
      if (!isUnit(l.unit)) throw new InputError("Choose a unit from the list.", `${lf}.unit`);
      const from = clean(l.from, 120).toLowerCase();
      if (from) {
        if (l.use) learned[from] = l.use.id;
        else delete learned[from];
      }
      if (!(qty > 0)) {
        withoutAmount.push(clean(l.text, 300) || clean(l.newName, 120));
        continue;
      }
      let use = l.use;
      if (!use) {
        const nm = clean(l.newName, 120);
        if (!nm) continue;
        const k = nameKey(nm);
        let id = byKey.get(k);
        if (!id) {
          id = await createIngredient(scope, ctx, { name: nm });
          byKey.set(k, id);
          newIngredients.push(nm);
          createdIngredients.push({ id, name: nm });
        }
        use = { id, kind: "ingredient" };
      }
      lines.push(
        use.kind === "group" ? { groupId: use.id, qty: r4(qty), unit: l.unit } : { ingredientId: use.id, qty: r4(qty), unit: l.unit },
      );
    }
    const minutes = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 2880 ? v : undefined);
    const steps = (Array.isArray(d.steps) ? d.steps : [])
      .slice(0, 100)
      .map((t, i) => {
        const tm = Array.isArray(d.stepTimes) ? d.stepTimes[i] : null;
        const handsOnMin = minutes(tm?.handsOnMin);
        const restMin = minutes(tm?.restMin);
        return { text: clean(t, 4000), ...(handsOnMin ? { handsOnMin } : {}), ...(restMin ? { restMin } : {}) };
      })
      .filter((s) => s.text);
    if (withoutAmount.length) steps.push({ text: `Without a quantity in the original: ${withoutAmount.join("; ")}` });
    const n = d.nutrition == null ? { nutrition: null } : cleanNutrition(d.nutrition);
    const id = await saveRecipe(scope, ctx, {
      name: d.name,
      servings: Number(d.servings),
      steps,
      lines,
      photos: d.imageId ? [String(d.imageId)] : [],
      source: { type: d.source.type, ref: d.source.ref, url: d.source.url, at: ctx.now ?? Date.now() },
      referenceNutrition: "nutrition" in n ? n.nutrition : null,
    }).catch((e: unknown) => {
      if (e instanceof InputError)
        throw new InputError(`${clean(d.name, 120) || "A recipe"}: ${e.message}`, e.field ? `${field}.${e.field}` : field, {
          key: "{{v1}}: {{message}}",
          values: { v1: clean(d.name, 120) || "A recipe", message: e.message },
        });
      throw e;
    });
    created.push({ id, name: clean(d.name, 120) });
  }
  const keys = Object.keys(learned);
  for (const k of keys.slice(0, Math.max(0, keys.length - 3000))) delete learned[k];
  await write(scope, LEARNED, learned);
  return { recipes: created, newIngredients, createdIngredients };
}
