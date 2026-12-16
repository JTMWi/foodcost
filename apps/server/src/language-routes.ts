import type { Context, Hono } from "hono";
import { getPersonSetting, LANGUAGES, setPersonSetting } from "@foodcost/auth";
import { InputError } from "@foodcost/kitchen";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The language a person chose for the screens, the same on every device they sign in on. Any member reads and sets their own: the
 * person is the signed-in one, never an id in the request. The path is shared by every app (`SHARED` in `app-routes.ts`) and app only.
 * Null while the person has not chosen: the browser's languages then decide. A language the apps have no texts for yet is still
 * accepted; the screens fall back to English until its folder exists.
 */
export function languageRoutes(app: Hono<Env>, k: Kit) {
  const { run, body } = k;
  const view = async (c: Context<Env>) => {
    const saved = await run(c, (s) => getPersonSetting(s, c.get("member").userId, "app.language"));
    return { language: (LANGUAGES as readonly string[]).includes(saved ?? "") ? saved : null, languages: LANGUAGES };
  };
  app.get("/language", async (c) => c.json(await view(c)));
  app.put("/language", async (c) => {
    const input = await body<{ language?: unknown }>(c);
    if (input.language !== null && !(LANGUAGES as readonly unknown[]).includes(input.language))
      throw new InputError("Choose one of the languages.", "language");
    await run(c, (s) => setPersonSetting(s, c.get("member").userId, "app.language", input.language as string | null));
    return c.json(await view(c));
  });
}
