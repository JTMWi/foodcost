import type { Hono } from "hono";
import {
  deleteMenuItem,
  getMenuItem,
  getMenuSettings,
  listMenuItems,
  saveMenuItem,
  setMenuSettings,
  type MenuItemInput,
  type MenuSettings,
} from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/** Menu items and menu settings. */
export function menuRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, changeContext, run, body, company } = k;
  // Menu items. Prices and costs only for roles that may see them.
  // Read the company before opening the company transaction: SQLite has one connection.

  app.get("/menu", async (c) => {
    if (!allowed(c, "menu", "read")) return refuse(c);
    const co = await company(c);
    return c.json(
      await run(c, async (s) =>
        listMenuItems(s, { withCosts: allowed(c, "cost", "read"), ...co, settings: await getMenuSettings(s, co.country) }),
      ),
    );
  });
  app.get("/menu/:id", async (c) => {
    if (!allowed(c, "menu", "read")) return refuse(c);
    const co = await company(c);
    const m = await run(c, async (s) =>
      getMenuItem(s, c.req.param("id"), {
        withCosts: allowed(c, "cost", "read"),
        withPrices: allowed(c, "price", "read"),
        ...co,
        settings: await getMenuSettings(s, co.country),
      }),
    );
    return m ? c.json(m) : c.json({ error: "That menu item doesn't exist." }, 404);
  });
  app.post("/menu", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<MenuItemInput>(c);
    const ctx = changeContext(c);
    const id = await run(c, (s) => saveMenuItem(s, ctx, input));
    return c.json({ id, batchId: ctx.batchId }, 201);
  });
  app.put("/menu/:id", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<MenuItemInput>(c);
    const ctx = changeContext(c);
    await run(c, (s) => saveMenuItem(s, ctx, input, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.delete("/menu/:id", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const ctx = changeContext(c);
    await run(c, (s) => deleteMenuItem(s, ctx, c.req.param("id")));
    return c.json({ batchId: ctx.batchId });
  });
  app.get("/menu-settings", async (c) => {
    if (!allowed(c, "menu", "read")) return refuse(c);
    const co = await company(c);
    return c.json(await run(c, async (s) => ({ ...(await getMenuSettings(s, co.country)), pricesIncludeTax: co.pricesIncludeTax })));
  });
  app.put("/menu-settings", async (c) => {
    if (!allowed(c, "menu", "write")) return refuse(c);
    const input = await body<MenuSettings>(c);
    return c.json(await run(c, (s) => setMenuSettings(s, input)));
  });
}
