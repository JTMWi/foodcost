import type { Context, Hono } from "hono";
import { withCompany, type ChangeContext, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import {
  commitImport, forgetLearned, getImportSettings, importContext, mealieAbout, mealieConfig, mealieList, mealiePicture, mealieRecipe, pagePictures, pageRecipe, setMealieSettings, toDraft,
  type CommitDraft, type Draft, type MealieConfig,
} from "@foodcost/importer";
import { InputError, saveImage } from "@foodcost/kitchen";

type Member = { userId: string; companyId: string; role: string };
type Env = { Variables: { member: Member } };
interface Helpers {
  allowed: (c: Context<Env>, resource: "recipe" | "price" | "settings", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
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
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]!); } }));
    return out;
  };

  app.get("/import/settings", async (c) => {
    if (!imports(c)) return h.refuse(c);
    return c.json({ ...(await run(c, getImportSettings)), editable: h.allowed(c, "settings", "write") });
  });
  app.put("/import/settings", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ mealie?: { url?: string | null; token?: string | null } }>(c);
    return c.json({ ...(await run(c, (s) => setMealieSettings(s, sealer, input.mealie ?? {}))), editable: true });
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
    try { list = await mealieList(cfg); } catch (e) { return c.json({ error: (e as Error).message }, 502); }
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
      } catch (e) { errors.push({ ref: j.x, error: (e as Error).message.slice(0, 300) }); return null; }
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
        drafts.push({ ...toDraft(x.source, x.ref, ctx.names, ctx.learned, ctx.imported.get(x.ref.ref) ?? null), images, image: images.length === 1 ? images[0]!.id : null });
      }
      return drafts;
    });
    return c.json({ drafts, errors });
  });
  app.post("/import/commit", async (c) => {
    if (!imports(c)) return h.refuse(c);
    const input = await h.body<{ drafts: CommitDraft[] }>(c);
    const ctx: ChangeContext = { userId: c.get("member").userId, source: "import", batchId: crypto.randomUUID() };
    const out = await run(c, (s) => commitImport(s, ctx, input.drafts));
    return c.json({ ...out, batchId: ctx.batchId }, 201);
  });
}
