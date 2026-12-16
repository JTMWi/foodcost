import type { Hono } from "hono";
import { deleteRecipe, getRecipe, listRecipes, saveRecipe, type RecipeInput, getImage, saveImage } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/** Recipes and their pictures. */
export function recipeRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body, company } = k;
  app.get("/recipes", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const co = await company(c);
    return c.json(await run(c, (s) => listRecipes(s, { withCosts: allowed(c, "cost", "read"), pricesIncludeTax: co.pricesIncludeTax })));
  });
  app.get("/recipes/:id", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    const r = await run(c, (s) => getRecipe(s, c.req.param("id"), { withCosts: allowed(c, "cost", "read") }));
    return r ? c.json(r) : c.json({ error: "That recipe doesn't exist." }, 404);
  });
  app.post("/recipes", async (c) => {
    if (!allowed(c, "recipe", "write")) return refuse(c);
    const input = await body<RecipeInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => saveRecipe(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/recipes/:id", async (c) => {
    if (!allowed(c, "recipe", "write")) return refuse(c);
    const input = await body<RecipeInput>(c);
    const ctx = changeContext(c);
    await run(c, (s) => saveRecipe(s, ctx, input, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/recipes/:id", async (c) => {
    if (!allowed(c, "recipe", "delete")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => deleteRecipe(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });

  // Pictures: the body is the image itself (the phone shrinks it first).
  app.post("/images", async (c) => {
    // A dish has pictures too (how it is served), so whoever writes dishes may add one.
    if (!allowed(c, "recipe", "write") && !allowed(c, "menu", "write")) return refuse(c);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const id = await run(c, (s) => saveImage(s, bytes, { userId: c.get("member").userId }));
    return c.json({ id }, 201);
  });
  app.get("/images/:id", async (c) => {
    if (!allowed(c, "recipe", "read") && !allowed(c, "menu", "read")) return refuse(c);
    const img = await run(c, (s) => getImage(s, c.req.param("id")));
    if (!img) return c.json({ error: "That picture doesn't exist." }, 404);
    // Only picture types are served as such; anything else (an old or damaged row) is a plain download.
    const safe = ["image/jpeg", "image/png", "image/webp"].includes(img.mime);
    c.header("Content-Type", safe ? img.mime : "application/octet-stream");
    if (!safe) c.header("Content-Disposition", "attachment");
    c.header("Cache-Control", "private, max-age=31536000, immutable");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(img.data as Uint8Array<ArrayBuffer>);
  });
}
