import { InputError, type CompanyScope } from "@foodcost/db";

/**
 * What a person chooses for themselves in one business (ADR 0028), kept in `person_settings`: per person, not per phone.
 * Only the keys listed here exist, so a body can never write an arbitrary key.
 * - `recipe.showNutrition`: "1" or "0", whether nutrition is drawn on recipes and dishes. No row: the person has not chosen.
 * - `app.openOn`: one of `OPEN_ON`, the tab the phone app opens on (Home dashboard plan, phase 5). No row: Home.
 * - `app.language`: one of `LANGUAGES`, the language of the screens (and later mail and notices) for this person on every device. No row: the browser decides.
 * - `home.layout`: JSON `{ v: 1, order, hidden }`, the person's own order of Home's blocks and the ones they hid (ADR 0032, "Blocks a
 *   person can arrange"). No row: the standard order. It only orders and hides: what a person may see is decided where each block is answered.
 */
export const PERSON_KEYS = ["recipe.showNutrition", "app.openOn", "home.layout", "app.language"] as const;
/** The languages a person may choose for the screens (ADR 0015); a folder of texts is added for each, English is the fallback. */
export const LANGUAGES = ["en", "nl", "fr"] as const;
/** The tabs of the phone app a person may open on (never the last one, which is where the business is run). */
export const OPEN_ON = ["home", "recipes", "prices", "menu", "stock"] as const;
export type PersonKey = (typeof PERSON_KEYS)[number];

export async function getPersonSetting(scope: CompanyScope, userId: string, key: PersonKey): Promise<string | null> {
  const row = await scope
    .selectFrom("person_settings")
    .select("value")
    .where("user_id", "=", userId)
    .where("key", "=", key)
    .executeTakeFirst();
  return row?.value ?? null;
}

/** Saves a choice; `null` takes it back (the person has not chosen again). */
export async function setPersonSetting(scope: CompanyScope, userId: string, key: PersonKey, value: string | null, now = Date.now()) {
  if (value === null) {
    await scope.deleteFrom("person_settings").where("user_id", "=", userId).where("key", "=", key).execute();
    return;
  }
  await scope
    .insertInto("person_settings", { user_id: userId, key, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "user_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
}

/**
 * Every block Home has, by the id a layout names it with. The screens keep the same list with its standard order (`HOME_DEFAULT` in
 * `@foodcost/ui`, which a test compares with this one): this side only knows which names exist, so a body can never store another.
 */
export const HOME_BLOCKS = [
  "next-shift",
  "clock",
  "hours",
  "student",
  "extra-days",
  "tasks",
  "who-is-in",
  "answers",
  "due",
  "low-stock",
  "orders",
  "sold",
  "supplier-prices",
  "quotes",
  "temperatures",
] as const;
export type HomeBlock = (typeof HOME_BLOCKS)[number];
/** A person's Home: the blocks in their order (the ones they have placed), and the ones they do not want to see. */
export interface HomeLayout {
  order: HomeBlock[];
  hidden: HomeBlock[];
}

const known = (id: unknown): id is HomeBlock => (HOME_BLOCKS as readonly unknown[]).includes(id);
/** A list of block ids as a person sent it: only blocks that exist, each once. */
function blockList(input: unknown, field: "order" | "hidden"): HomeBlock[] {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > HOME_BLOCKS.length) throw new InputError("Send the blocks of Home as a list.", field);
  if (!input.every(known)) throw new InputError("One of these blocks does not exist on Home.", field);
  if (new Set(input).size !== input.length) throw new InputError("A block is named twice.", field);
  return input;
}
/** What a person sent as their layout, checked. */
export function cleanLayout(input: { order?: unknown; hidden?: unknown }): HomeLayout {
  return { order: blockList(input.order, "order"), hidden: blockList(input.hidden, "hidden") };
}

/** The person's layout, or null while they have not arranged Home. A block that no longer exists is left out, never an error. */
export async function getHomeLayout(scope: CompanyScope, userId: string): Promise<HomeLayout | null> {
  const saved = await getPersonSetting(scope, userId, "home.layout");
  if (!saved) return null;
  try {
    const value = JSON.parse(saved) as { order?: unknown; hidden?: unknown };
    const list = (v: unknown) => [...new Set(Array.isArray(v) ? v.filter(known) : [])];
    return { order: list(value.order), hidden: list(value.hidden) };
  } catch {
    return null;
  }
}

/** Saves the layout; `null` goes back to the standard order. */
export async function setHomeLayout(scope: CompanyScope, userId: string, layout: HomeLayout | null, now = Date.now()) {
  await setPersonSetting(scope, userId, "home.layout", layout ? JSON.stringify({ v: 1, ...layout }) : null, now);
}
