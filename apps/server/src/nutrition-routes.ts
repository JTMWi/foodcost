import type { Access } from "@foodcost/auth";
import type { Context, Hono } from "hono";
import { withCompany, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import {
  getNutritionSettings,
  nutritionConfig,
  builtinDetail,
  searchNutrition,
  setNutritionSettings,
  testNutritionSource,
  usdaDetail,
} from "@foodcost/importer";
import { InputError } from "@foodcost/kitchen";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member } };
interface Helpers {
  allowed: (c: Context<Env>, resource: "price" | "settings", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
}

/**
 * Nutrition lookups (USDA FoodData Central, Open Food Facts) under
 * /api/kitchen/nutrition, for people who edit the price list. The settings
 * are read inside the company transaction; the other servers are called
 * after it.
 */
export function nutritionRoutes(app: Hono<Env>, db: Db, sealer: Sealer | null, h: Helpers) {
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  const looksUp = (c: Context<Env>) => h.allowed(c, "price", "write");
  const config = (c: Context<Env>) => run(c, (s) => nutritionConfig(s, sealer));

  app.get("/nutrition/settings", async (c) => {
    if (!looksUp(c)) return h.refuse(c);
    return c.json({ ...(await run(c, getNutritionSettings)), editable: h.allowed(c, "settings", "write") });
  });
  app.put("/nutrition/settings", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{
      usda?: { enabled?: boolean; key?: string };
      off?: { enabled?: boolean };
      lists?: Record<string, boolean> | null;
    }>(c);
    return c.json({ ...(await run(c, (s) => setNutritionSettings(s, sealer, input))), editable: true });
  });
  app.post("/nutrition/test", async (c) => {
    if (!looksUp(c)) return h.refuse(c);
    const input = await h.body<{ source?: string; key?: string }>(c);
    if (input.source !== "usda" && input.source !== "off") throw new InputError("Choose USDA or Open Food Facts.", "source");
    return c.json({ source: input.source, ...(await testNutritionSource(await config(c), input.source, input.key)) });
  });
  app.get("/nutrition/search", async (c) => {
    if (!looksUp(c)) return h.refuse(c);
    const source = c.req.query("source") ?? "all";
    if (source !== "all" && source !== "usda" && source !== "off") throw new InputError("Choose USDA, Open Food Facts or both.", "source");
    return c.json(await searchNutrition(await config(c), c.req.query("q") ?? "", { source, branded: c.req.query("branded") === "true" }));
  });
  app.get("/nutrition/detail", async (c) => {
    if (!looksUp(c)) return h.refuse(c);
    if (c.req.query("source") !== "usda") return c.json({ gramsPerMl: null, gramsPerPiece: null, note: "" });
    // A food of the built-in list is answered from it, without a call to USDA.
    const own = builtinDetail(c.req.query("id") ?? "");
    if (own) return c.json(own);
    const cfg = await config(c);
    try {
      return c.json(await usdaDetail(c.req.query("id") ?? "", { key: cfg.usda.key }));
    } catch (e) {
      if (e instanceof InputError) throw e;
      return c.json({ error: (e as Error).message }, 502);
    }
  });
}
