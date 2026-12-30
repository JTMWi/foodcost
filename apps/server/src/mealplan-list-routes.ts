import type { Hono } from "hono";
import { getCompanyApps } from "@foodcost/auth";
import { InputError } from "@foodcost/db";
import { getWeek } from "@foodcost/mealplan";
import {
  changeShoppingList,
  createShoppingList,
  getShoppingList,
  listShoppingLists,
  noteLine,
  refreshShoppingList,
  removeShoppingList,
  setBought,
  type ShoppingDish,
} from "@foodcost/stock";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Meal plan, phase 4 (John, 29 Dec): shopping lists that are kept. A list is made from a week of the plan by a button (`mealplan write`); anyone who
 * reads the meal plan opens it, and whoever may count stock (`stock count`) ticks lines and changes the amount bought, which puts the difference into
 * stock at once, so a shopper's ticks show for everyone and stock is right when the trip ends. Notes: on the list and on each line, by whoever
 * writes the plan or counts stock. Nothing is ordered. This file joins the meal plan, the stock and the saved lists in one place.
 */
export function mealPlanListRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run, body } = k;
  const today = () => new Date().toISOString().slice(0, 10);
  const mayShop = (c: Parameters<typeof allowed>[0]) => allowed(c, "mealplan", "read") && allowed(c, "stock", "count");
  const mayNote = (c: Parameters<typeof allowed>[0]) => allowed(c, "mealplan", "write") || mayShop(c);

  /** The dishes of the week of a list that are not past: what the list is made from, and made from again by Refresh. */
  const dishesOf = async (s: Parameters<Parameters<typeof run>[1]>[0], siteId: string, from: string): Promise<ShoppingDish[]> => {
    const week = await getWeek(s, siteId, from);
    const day = today();
    return week.entries.flatMap((e) =>
      e.recipeId && e.recipeName && e.day >= day
        ? [{ recipeId: e.recipeId, recipeName: e.recipeName, day: e.day, servings: e.servings }]
        : [],
    );
  };

  app.get("/mealplan/lists", async (c) => {
    if (!allowed(c, "mealplan", "read")) return refuse(c);
    const siteId = c.req.query("siteId");
    if (!siteId) throw new InputError("Choose a site.", "siteId");
    return c.json(await run(c, (s) => listShoppingLists(s, siteId)));
  });

  app.post("/mealplan/lists", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const input = await body<{ siteId?: unknown; from?: unknown; note?: unknown; locationId?: unknown }>(c);
    const userId = c.get("member").userId;
    return c.json(
      await run(c, async (s) => {
        const week = await getWeek(s, input.siteId, input.from);
        const id = await createShoppingList(s, {
          siteId: week.siteId,
          from: week.from,
          dishes: await dishesOf(s, week.siteId, week.from),
          userId,
          note: input.note,
          locationId: typeof input.locationId === "string" && input.locationId ? input.locationId : null,
        });
        return { id };
      }),
    );
  });

  app.get("/mealplan/lists/:id", async (c) => {
    if (!allowed(c, "mealplan", "read")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        const list = await getShoppingList(s, id);
        const apps = await getCompanyApps(s, "kitchen");
        // How many lines a refresh would change: the plan may have moved since the list was made. A finished list is left as it is.
        const changes =
          list.status === "open"
            ? await refreshShoppingList(s, id, { dishes: await dishesOf(s, list.siteId, list.from), dryRun: true })
            : null;
        return {
          ...list,
          stockOn: apps.stock,
          mayShop: mayShop(c),
          mayNote: mayNote(c),
          mayMake: allowed(c, "mealplan", "write"),
          changes,
        };
      }),
    );
  });

  app.put("/mealplan/lists/:id", async (c) => {
    const input = await body<{ note?: unknown; locationId?: unknown; status?: unknown }>(c);
    // The note is for anyone who may note; the place and the status belong to whoever plans, or to a shopper who ends the trip.
    const onlyNote = Object.keys(input).every((key) => key === "note");
    const onlyStatus = Object.keys(input).every((key) => key === "status");
    if (!(onlyNote ? mayNote(c) : onlyStatus ? mayNote(c) : allowed(c, "mealplan", "write"))) return refuse(c);
    await run(c, (s) => changeShoppingList(s, c.req.param("id"), input));
    return c.json({ ok: true });
  });

  app.delete("/mealplan/lists/:id", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    await run(c, (s) => removeShoppingList(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  app.post("/mealplan/lists/:id/refresh", async (c) => {
    if (!allowed(c, "mealplan", "write")) return refuse(c);
    const id = c.req.param("id");
    return c.json(
      await run(c, async (s) => {
        const list = await getShoppingList(s, id);
        if (list.status === "done") throw new InputError("Open the list again before refreshing it.");
        return refreshShoppingList(s, id, { dishes: await dishesOf(s, list.siteId, list.from) });
      }),
    );
  });

  app.put("/mealplan/lists/:id/lines/:lineId", async (c) => {
    const input = await body<{ bought?: unknown; note?: unknown; eventId?: unknown }>(c);
    const bought = "bought" in input;
    if (bought ? !mayShop(c) : !mayNote(c)) return refuse(c);
    const id = c.req.param("id");
    const lineId = c.req.param("lineId");
    const userId = c.get("member").userId;
    return c.json(
      await run(c, async (s) => {
        if ("note" in input) await noteLine(s, id, lineId, input.note);
        if (!bought) return { notInStock: false };
        const apps = await getCompanyApps(s, "kitchen");
        const r = await setBought(s, id, lineId, {
          bought: input.bought,
          eventId: typeof input.eventId === "string" ? input.eventId : null,
          userId,
          stock: apps.stock,
        });
        return { notInStock: r.notInStock };
      }),
    );
  });
}
