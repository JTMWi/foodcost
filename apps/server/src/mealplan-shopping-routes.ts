import type { Hono } from "hono";
import { InputError } from "@foodcost/db";
import { getWeek } from "@foodcost/mealplan";
import { shoppingList, shoppingTable } from "@foodcost/stock";
import { csvOr, type Env, type Kit } from "./route-kit.ts";

/**
 * Meal plan, phase 3 (John, 29 Dec): the shopping list of a week. It is worked out again on every ask from the dishes of the week that have a recipe
 * (days before today left out) against what the site holds and has on order, in whole supplier packs, and stored nowhere; it orders nothing.
 * Prices come only for someone who may read costs. This file is the one place that joins the meal plan to stock for reading.
 */
export function mealPlanShoppingRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, refuse, run } = k;
  app.get("/mealplan/shopping", async (c) => {
    if (!allowed(c, "mealplan", "read")) return refuse(c);
    const withPrices = allowed(c, "cost", "read") && allowed(c, "price", "read");
    const today = new Date().toISOString().slice(0, 10);
    const list = await run(c, async (s) => {
      const week = await getWeek(s, c.req.query("siteId"), c.req.query("from"));
      if (!week) throw new InputError("Choose a week.", "from");
      const dishes = week.entries.flatMap((e) =>
        e.recipeId && e.recipeName && e.day >= today
          ? [{ recipeId: e.recipeId, recipeName: e.recipeName, day: e.day, servings: e.servings }]
          : [],
      );
      const shopping = await shoppingList(s, { siteId: week.siteId, dishes, withPrices });
      return { ...shopping, from: week.from, dishes: dishes.length };
    });
    return csvOr(c, list, shoppingTable(list), "shopping-list");
  });
}
