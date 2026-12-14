import type { Context, Hono } from "hono";
import { getPersonSetting, OPEN_ON, setPersonSetting } from "@foodcost/auth";
import { getAllergenDisplay, InputError } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * What a person chose for themselves (ADR 0028), the same on every phone they use: whether recipes and dishes show nutrition.
 * Any member reads and sets their own, never another person's: the person is the signed-in one, never an id in the request.
 * While the allergen display is off nothing changes for anyone: everyone sees nutrition and the choice is not offered.
 * With it on, someone who sees costs starts with nutrition on and everyone else (cooks, kitchen help) with it off, until they choose.
 */
export function personRoutes(app: Hono<Env>, k: Kit) {
  const { allowed, run, body } = k;
  const view = async (c: Context<Env>) => {
    const userId = c.get("member").userId;
    const { display, saved } = await run(c, async (s) => ({
      display: await getAllergenDisplay(s),
      saved: await getPersonSetting(s, userId, "recipe.showNutrition"),
    }));
    const choice = saved === "1" ? true : saved === "0" ? false : null;
    return {
      /** Whether the choice is offered at all. */
      canChoose: display,
      /** What this person chose; null when they have not. */
      showNutrition: choice,
      /** What the screens draw: the choice, else what suits the role. */
      effective: display ? (choice ?? allowed(c, "cost", "read")) : true,
    };
  };
  app.get("/person-settings", async (c) => c.json(await view(c)));
  app.put("/person-settings", async (c) => {
    const input = await body<{ showNutrition?: unknown }>(c);
    if (input.showNutrition !== undefined) {
      if (input.showNutrition !== null && typeof input.showNutrition !== "boolean")
        throw new InputError("Choose on or off.", "showNutrition");
      const value = input.showNutrition === null ? null : input.showNutrition ? "1" : "0";
      const userId = c.get("member").userId;
      await run(c, (s) => setPersonSetting(s, userId, "recipe.showNutrition", value));
    }
    return c.json(await view(c));
  });
  /** The tab the phone app opens on: the person's own choice, null while they have not chosen (it opens on Home). */
  const openOn = async (c: Context<Env>) => {
    const saved = await run(c, (s) => getPersonSetting(s, c.get("member").userId, "app.openOn"));
    return { openOn: (OPEN_ON as readonly string[]).includes(saved ?? "") ? saved : null, options: OPEN_ON };
  };
  app.get("/open-on", async (c) => c.json(await openOn(c)));
  app.put("/open-on", async (c) => {
    const input = await body<{ openOn?: unknown }>(c);
    if (input.openOn !== null && !(OPEN_ON as readonly unknown[]).includes(input.openOn))
      throw new InputError("Choose one of the tabs.", "openOn");
    await run(c, (s) => setPersonSetting(s, c.get("member").userId, "app.openOn", input.openOn as string | null));
    return c.json(await openOn(c));
  });
}
