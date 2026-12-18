import { type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/*
 * Words a business changed on the screens (ADR 0036). The apps' own catalogues stay as they are in the code; what a business types
 * in the back office, Texts, is kept on top of them as one company setting: part -> language -> key -> text. A part is one app's
 * catalogue ("web", "admin", "shifts", "ui", ...), a key is the name inside it. Nothing here knows English, so the check of
 * {{values}} is the screen's; the server only bounds sizes and shapes.
 */
export type TextOverrides = Record<string, Record<string, Record<string, string>>>;
export const TEXT_OVERRIDES_KEY = "texts.overrides";
export const TEXT_OVERRIDES_MAX = 5000;
const PART = /^[a-z][A-Za-z0-9-]{0,30}$/;
const LANGUAGE = /^[a-z]{2}$/;
const KEY = /^[A-Za-z0-9_.-]{1,120}$/;
const TEXT_MAX = 2000;

export async function getTextOverrides(scope: CompanyScope): Promise<TextOverrides> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", TEXT_OVERRIDES_KEY).executeTakeFirst();
  if (!row) return {};
  try {
    const parsed: unknown = JSON.parse(row.value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as TextOverrides) : {};
  } catch {
    return {};
  }
}

/** How many words are changed in all. */
export const countOverrides = (o: TextOverrides) =>
  Object.values(o).reduce((n, langs) => n + Object.values(langs).reduce((m, keys) => m + Object.keys(keys).length, 0), 0);

/** Changes one text; empty text (or null) takes the change away so the code's own words show again. Returns everything now kept. */
export async function setTextOverride(scope: CompanyScope, input: unknown, now = Date.now()): Promise<TextOverrides> {
  const { part, language, key, text } = (input ?? {}) as Record<string, unknown>;
  if (typeof part !== "string" || !PART.test(part)) throw new InputError("Choose which app the text is in.", "part");
  if (typeof language !== "string" || !LANGUAGE.test(language)) throw new InputError("Choose the language of the text.", "language");
  if (typeof key !== "string" || !KEY.test(key)) throw new InputError("That text has no usable name.", "key");
  if (text != null && typeof text !== "string") throw new InputError("Send the text as words.", "text");
  const clean = (text ?? "").trim();
  if (clean.length > TEXT_MAX)
    throw new InputError(`Keep a text under ${TEXT_MAX} characters.`, "text", {
      key: "Keep a text under {{TEXT_MAX}} characters.",
      values: { TEXT_MAX },
    });
  const all = await getTextOverrides(scope);
  if (clean === "") {
    const keys = all[part]?.[language];
    if (keys) {
      delete keys[key];
      if (Object.keys(keys).length === 0) delete all[part]![language];
      if (Object.keys(all[part]!).length === 0) delete all[part];
    }
  } else {
    if (countOverrides(all) >= TEXT_OVERRIDES_MAX && all[part]?.[language]?.[key] === undefined)
      throw new InputError("Too many texts are changed. Export them, then take some away.", "key");
    ((all[part] ??= {})[language] ??= {})[key] = clean;
  }
  const value = JSON.stringify(all);
  await scope
    .insertInto("company_settings", { key: TEXT_OVERRIDES_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return all;
}
