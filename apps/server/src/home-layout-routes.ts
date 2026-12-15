import type { Context, Hono } from "hono";
import { cleanLayout, getHomeLayout, HOME_BLOCKS, setHomeLayout } from "@foodcost/auth";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * A person's own order of Home's blocks and the ones they hid (ADR 0032, "Blocks a person can arrange"). Any member reads and sets
 * their own: the person is the signed-in one, never an id in the request. It is the same for the phone app and for shift planning,
 * so the path is shared (`SHARED` in `app-routes.ts`) and this file imports nothing of either app. A layout never shows anything:
 * each block is still answered, or not, by the route behind it.
 */
export function homeLayoutRoutes(app: Hono<Env>, k: Kit) {
  const { run, body } = k;
  const view = async (c: Context<Env>) => ({
    /** Null while the person has not arranged Home: the screens then use their standard order. */
    layout: await run(c, (s) => getHomeLayout(s, c.get("member").userId)),
    blocks: HOME_BLOCKS,
  });
  app.get("/home-layout", async (c) => c.json(await view(c)));
  app.put("/home-layout", async (c) => {
    const layout = cleanLayout(await body<{ order?: unknown; hidden?: unknown }>(c));
    await run(c, (s) => setHomeLayout(s, c.get("member").userId, layout));
    return c.json(await view(c));
  });
  /** Back to the standard order. */
  app.delete("/home-layout", async (c) => {
    await run(c, (s) => setHomeLayout(s, c.get("member").userId, null));
    return c.json(await view(c));
  });
}
