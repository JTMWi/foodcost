import type { Hono } from "hono";
import {
  addCookbook,
  addRecipesToCookbook,
  listCookbooks,
  orderCookbooks,
  removeCookbook,
  renameCookbook,
  setRecipeCookbooks,
} from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Cookbooks for recipes: whoever reads recipes sees them, whoever may organize recipes (owners, admins, managers and chefs, not cooks) makes, renames, orders and takes them away. A cookbook
 * only groups; taking one away never touches a recipe.
 */
export function cookbookRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body } = k;
  app.get("/cookbooks", async (c) => {
    if (!allowed(c, "recipe", "read")) return refuse(c);
    return c.json(await run(c, (s) => listCookbooks(s)));
  });
  app.post("/cookbooks", async (c) => {
    if (!allowed(c, "recipe", "organize")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => addCookbook(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  // Registered before `/cookbooks/:id`, which would take "order" for an id.
  app.put("/cookbooks/order", async (c) => {
    if (!allowed(c, "recipe", "organize")) return refuse(c);
    const input = await body<{ ids?: unknown }>(c);
    const ctx = changeContext(c);
    await run(c, (s) => orderCookbooks(s, ctx, input.ids));
    return c.json({ batchId: ctx.batchId });
  });
  app.put("/cookbooks/:id", async (c) => {
    if (!allowed(c, "recipe", "organize")) return refuse(c);
    const input = await body<{ name?: unknown }>(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => renameCookbook(s, ctx, c.req.param("id"), input))))
      return c.json({ error: "That cookbook isn't here any more." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/cookbooks/:id", async (c) => {
    if (!allowed(c, "recipe", "organize")) return refuse(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => removeCookbook(s, ctx, c.req.param("id")))))
      return c.json({ error: "That cookbook isn't here any more." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
  // Several recipes at once onto one cookbook; what is on it already stays, and asking twice changes nothing.
  app.post("/cookbooks/:id/recipes", async (c) => {
    if (!allowed(c, "recipe", "organize")) return refuse(c);
    const input = await body<{ recipeIds?: unknown }>(c);
    const ctx = changeContext(c);
    const added = await run(c, (s) => addRecipesToCookbook(s, ctx, c.req.param("id"), input.recipeIds));
    if (added === null) return c.json({ error: "That cookbook isn't here any more." }, 404);
    return c.json({ added, batchId: ctx.batchId });
  });
  app.put("/recipes/:id/cookbooks", async (c) => {
    if (!allowed(c, "recipe", "organize")) return refuse(c);
    const input = await body<{ cookbookIds?: unknown }>(c);
    const ctx = changeContext(c);
    if (!(await run(c, (s) => setRecipeCookbooks(s, ctx, c.req.param("id"), input.cookbookIds))))
      return c.json({ error: "That recipe doesn't exist." }, 404);
    return c.json({ batchId: ctx.batchId });
  });
}
