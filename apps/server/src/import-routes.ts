import type { Access } from "@foodcost/auth";
import type { Context, Hono } from "hono";
import { withCompany, type ChangeContext, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import {
  commitImport,
  forgetLearned,
  guessNutrition,
  nutritionConfig,
  getImportSettings,
  importContext,
  mealieAbout,
  mealieConfig,
  mealieList,
  mealiePicture,
  mealieRecipe,
  pagePictures,
  pageRecipe,
  setMealieSettings,
  toDraft,
  type CommitDraft,
  type Draft,
  type MealieConfig,
} from "@foodcost/importer";
import { addRecipesToCookbook, InputError, listCookbooks, saveImage, updateIngredient } from "@foodcost/kitchen";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member } };
interface Helpers {
  allowed: (c: Context<Env>, resource: "recipe" | "price" | "settings", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
  log: (c: Context<Env>, kind: string, detail?: Record<string, unknown>) => Promise<void>;
}

/**
 * Recipe import from Mealie and web pages, under /api/kitchen/import. Other
 * servers are only contacted outside a database transaction, so a slow site
 * never holds the database. Importing needs both recipe and price writes,
 * because it can add ingredients to the price list.
 */
export function importRoutes(app: Hono<Env>, db: Db, sealer: Sealer | null, h: Helpers) {
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  const imports = (c: Context<Env>) => h.allowed(c, "recipe", "write") && h.allowed(c, "price", "write");
  const pool = async <T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> => {
    const out = new Array<R>(items.length);
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(n, items.length) }, async () => {
        while (i < items.length) {
          const k = i++;
          out[k] = await fn(items[k]!);
        }
      }),
    );
    return out;
  };

  app.get("/import/settings", async (c) => {
    if (!imports(c)) return h.refuse(c);
    return c.json({ ...(await run(c, getImportSettings)), editable: h.allowed(c, "settings", "write") });
  });
  app.put("/import/settings", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ mealie?: { url?: string | null; token?: string | null } }>(c);
    const saved = await run(c, (s) => setMealieSettings(s, sealer, input.mealie ?? {}));
    // Where the token goes is a security matter: say which address (never the token).
    if (input.mealie?.url !== undefined || input.mealie?.token !== undefined)
      await h.log(c, "mealie.settings_changed", { url: saved.mealie.url, tokenChanged: input.mealie?.token !== undefined });
    return c.json({ ...saved, editable: true });
  });
  app.delete("/import/learned", async (c) => {
    if (!imports(c)) return h.refuse(c);
    return c.json({ forgotten: await run(c, forgetLearned) });
  });

  async function savedMealie(c: Context<Env>): Promise<MealieConfig> {
    const cfg = await run(c, (s) => mealieConfig(s, sealer));
    if (!cfg) throw new InputError("Save the Mealie address and API token first.", "mealie");
    return cfg;
  }
  app.post("/import/mealie/test", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const t0 = Date.now();
    try {
      return c.json({ ok: true, ...(await mealieAbout(await savedMealie(c))), ms: Date.now() - t0 });
    } catch (e) {
      return c.json({ ok: false, error: (e as Error).message.slice(0, 300), ms: Date.now() - t0 });
    }
  });
  app.get("/import/mealie/recipes", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const cfg = await savedMealie(c);
    let list;
    try {
      list = await mealieList(cfg);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
    const { imported } = await run(c, importContext);
    return c.json(list.map((x) => ({ ...x, imported: imported.has(x.id) })));
  });

  app.post("/import/preview", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const input = await h.body<{ urls?: string[]; mealie?: string[] }>(c);
    const urls = (Array.isArray(input.urls) ? input.urls : []).map((u) => String(u).trim()).filter(Boolean);
    const slugs = (Array.isArray(input.mealie) ? input.mealie : []).map(String).filter(Boolean);
    if (!urls.length && !slugs.length) throw new InputError("Paste at least one web address, or pick recipes from Mealie.", "urls");
    if (urls.length + slugs.length > 25) throw new InputError("Import at most 25 recipes at a time.", "urls");
    const cfg = slugs.length ? await savedMealie(c) : null;
    const jobs = [...slugs.map((x) => ({ kind: "mealie" as const, x })), ...urls.map((x) => ({ kind: "url" as const, x }))];
    const errors: { ref: string; error: string }[] = [];
    const fetched = await pool(jobs, 3, async (j) => {
      try {
        const got = j.kind === "mealie" ? await mealieRecipe(cfg!, j.x) : await pageRecipe(j.x);
        const pictures = j.kind === "mealie" ? await mealiePicture(cfg!, got.ref.ref) : await pagePictures(got.source.images, got.ref.url);
        return { ...got, pictures };
      } catch (e) {
        errors.push({ ref: j.x, error: (e as Error).message.slice(0, 300) });
        return null;
      }
    });
    // Pictures are stored now so the preview can show them; the ones not picked are swept away after a day.
    const userId = c.get("member").userId;
    const drafts = await run(c, async (s) => {
      const ctx = await importContext(s);
      const drafts: Draft[] = [];
      for (const x of fetched) {
        if (!x) continue;
        const images = [];
        for (const p of x.pictures) images.push({ id: await saveImage(s, p.bytes, { userId }), from: p.from });
        drafts.push({
          ...toDraft(x.source, x.ref, ctx.names, ctx.learned, ctx.imported.get(x.ref.ref) ?? null),
          images,
          image: images.length === 1 ? images[0]!.id : null,
        });
      }
      return drafts;
    });
    return c.json({ drafts, errors });
  });
  app.post("/import/commit", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const input = await h.body<{ drafts: CommitDraft[]; autoNutrition?: boolean; cookbookIds?: string[] }>(c);
    // Cookbooks to put every imported recipe on: checked before anything is saved, so a refusal leaves nothing half done.
    const cookbookIds = [...new Set(input.cookbookIds ?? [])];
    if (cookbookIds.length) {
      if (!h.allowed(c, "recipe", "organize")) return h.refuse(c);
      const here = new Set((await run(c, (s) => listCookbooks(s))).map((b) => b.id));
      if (cookbookIds.some((id) => !here.has(id))) throw new InputError("One of those cookbooks isn't here any more.", "cookbookIds");
    }
    const ctx: ChangeContext = { userId: c.get("member").userId, source: "import", batchId: crypto.randomUUID() };
    const { createdIngredients, ...out } = await run(c, async (s) => {
      const made = await commitImport(s, ctx, input.drafts);
      // In the same save, so the import's one Undo takes the cookbook links away too.
      for (const id of cookbookIds)
        await addRecipesToCookbook(
          s,
          ctx,
          id,
          made.recipes.map((r) => r.id),
        );
      return made;
    });
    // Nutrition guesses for the ingredients the import added: looked up after the save, written in the
    // same change batch, so one undo still takes the whole import back.
    const nutritionFilled: { ingredient: string; from: string; database: string }[] = [];
    const nutritionMissing: string[] = [];
    if (input.autoNutrition === true && createdIngredients.length) {
      const cfg = await run(c, (s) => nutritionConfig(s, sealer));
      const targets = createdIngredients.slice(0, 40);
      const guesses = await pool(targets, 3, (i) => guessNutrition(cfg, i.name).catch(() => null));
      await run(c, async (s) => {
        for (const [k, g] of guesses.entries()) {
          const ing = targets[k]!;
          if (!g) {
            nutritionMissing.push(ing.name);
            continue;
          }
          const now = await s.selectFrom("ingredients").select("nutrition").where("id", "=", ing.id).executeTakeFirst();
          if (!now || now.nutrition) continue;
          await updateIngredient(s, ctx, ing.id, { nutrition: g.nutrition });
          nutritionFilled.push({ ingredient: ing.name, from: g.from, database: g.database });
        }
      });
      nutritionMissing.push(...createdIngredients.slice(40).map((i) => i.name));
    }
    return c.json({ ...out, nutritionFilled, nutritionMissing, batchId: ctx.batchId }, 201);
  });
}
