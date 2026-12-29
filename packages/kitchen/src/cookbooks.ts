import { createRow, deleteRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Cookbooks: shelves a business makes for its recipes (Beef, Veal, Soups, Stews...). A recipe may be on several, a recipe on none is just
 * "not in a cookbook", and nothing is made by default. Taking a cookbook away takes its links away and never a recipe. Every change goes
 * through the change history, so Undo brings a cookbook and its links back.
 */
export interface Cookbook {
  id: string;
  name: string;
  /** The recipes on it that are still in use, so a list can be filtered without asking again. */
  recipeIds: string[];
}

const MAX_COOKBOOKS = 100;
const cleanName = (raw: unknown): string => {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 40) throw new InputError("Give the cookbook a name of 1 to 40 characters.", "name");
  return name;
};

/** The cookbooks in their order, each with the recipes on it (recipes taken away are left out). */
export async function listCookbooks(scope: CompanyScope): Promise<Cookbook[]> {
  const books = await scope.selectFrom("cookbooks").select(["id", "name"]).orderBy("position").orderBy("name_key").execute();
  const live = new Set((await scope.selectFrom("recipes").select("id").where("archived_at", "is", null).execute()).map((r) => r.id));
  const links = await scope.selectFrom("cookbook_recipes").select(["cookbook_id", "recipe_id"]).execute();
  return books.map((b) => ({
    id: b.id,
    name: b.name,
    recipeIds: links.filter((l) => l.cookbook_id === b.id && live.has(l.recipe_id)).map((l) => l.recipe_id),
  }));
}

async function nameFree(scope: CompanyScope, name: string, except?: string): Promise<void> {
  const same = await scope.selectFrom("cookbooks").select("id").where("name_key", "=", name.toLowerCase()).executeTakeFirst();
  if (same && same.id !== except) throw new InputError("You already have a cookbook with that name.", "name");
}

export async function addCookbook(scope: CompanyScope, ctx: ChangeContext, input: { name?: unknown }): Promise<string> {
  const name = cleanName(input.name);
  await nameFree(scope, name);
  const all = await scope.selectFrom("cookbooks").select("position").execute();
  if (all.length >= MAX_COOKBOOKS) throw new InputError(`A business has at most ${MAX_COOKBOOKS} cookbooks.`, "name");
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "cookbooks",
    { id, name, name_key: name.toLowerCase(), position: all.reduce((m, r) => Math.max(m, r.position), 0) + 1 },
    `Cookbook ${name}`,
  );
  return id;
}

export async function renameCookbook(scope: CompanyScope, ctx: ChangeContext, id: string, input: { name?: unknown }): Promise<boolean> {
  const row = await scope.selectFrom("cookbooks").select("id").where("id", "=", id).executeTakeFirst();
  if (!row) return false;
  const name = cleanName(input.name);
  await nameFree(scope, name, id);
  await updateRow(scope, ctx, "cookbooks", id, { name, name_key: name.toLowerCase() }, `Cookbook ${name}`);
  return true;
}

/** Puts the cookbooks in the order given. A cookbook the list leaves out keeps its place after the others; only places that change are written. */
export async function orderCookbooks(scope: CompanyScope, ctx: ChangeContext, ids: unknown): Promise<void> {
  if (!Array.isArray(ids) || ids.some((i) => typeof i !== "string"))
    throw new InputError("Send the cookbooks in the order you want.", "ids");
  const rows = await scope.selectFrom("cookbooks").select(["id", "name", "position"]).orderBy("position").orderBy("name_key").execute();
  const named = ids as string[];
  const ordered = [...named.flatMap((i) => rows.filter((r) => r.id === i)), ...rows.filter((r) => !named.includes(r.id))];
  let place = 0;
  for (const r of ordered) {
    place += 1;
    if (r.position !== place) await updateRow(scope, ctx, "cookbooks", r.id, { position: place }, `Cookbook ${r.name}`);
  }
}

/** Takes a cookbook away with its links; the recipes stay. */
export async function removeCookbook(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<boolean> {
  const row = await scope.selectFrom("cookbooks").select(["id", "name"]).where("id", "=", id).executeTakeFirst();
  if (!row) return false;
  const label = `Cookbook ${row.name}`;
  for (const l of await scope.selectFrom("cookbook_recipes").select("id").where("cookbook_id", "=", id).execute())
    await deleteRow(scope, ctx, "cookbook_recipes", l.id, label);
  await deleteRow(scope, ctx, "cookbooks", id, label);
  return true;
}

/** Puts a recipe on exactly these cookbooks. Only the links that change are written. Returns false when the recipe is not here. */
export async function setRecipeCookbooks(scope: CompanyScope, ctx: ChangeContext, recipeId: string, ids: unknown): Promise<boolean> {
  const recipe = await scope.selectFrom("recipes").select(["id", "name"]).where("id", "=", recipeId).executeTakeFirst();
  if (!recipe) return false;
  if (!Array.isArray(ids) || ids.some((i) => typeof i !== "string")) throw new InputError("Choose cookbooks from the list.", "cookbookIds");
  const want = new Set(ids as string[]);
  const books = await scope.selectFrom("cookbooks").select("id").execute();
  if ([...want].some((i) => !books.some((b) => b.id === i)))
    throw new InputError("One of those cookbooks isn't here any more.", "cookbookIds");
  const label = `Cookbooks of ${recipe.name}`;
  const have = await scope.selectFrom("cookbook_recipes").select(["id", "cookbook_id"]).where("recipe_id", "=", recipeId).execute();
  for (const l of have) if (!want.has(l.cookbook_id)) await deleteRow(scope, ctx, "cookbook_recipes", l.id, label);
  for (const cookbookId of want)
    if (!have.some((l) => l.cookbook_id === cookbookId))
      await createRow(scope, ctx, "cookbook_recipes", { id: crypto.randomUUID(), cookbook_id: cookbookId, recipe_id: recipeId }, label);
  return true;
}

/**
 * Puts these recipes on one cookbook, next to what is already there: only the links that are missing are written, so asking twice changes
 * nothing. Returns how many recipes were added, or null when the cookbook is not here. A recipe id that is not here is refused.
 */
export async function addRecipesToCookbook(
  scope: CompanyScope,
  ctx: ChangeContext,
  cookbookId: string,
  recipeIds: unknown,
): Promise<number | null> {
  const book = await scope.selectFrom("cookbooks").select(["id", "name"]).where("id", "=", cookbookId).executeTakeFirst();
  if (!book) return null;
  if (!Array.isArray(recipeIds) || recipeIds.some((i) => typeof i !== "string"))
    throw new InputError("Choose recipes from the list.", "recipeIds");
  const want = [...new Set(recipeIds as string[])];
  const here = new Set((await scope.selectFrom("recipes").select("id").execute()).map((r) => r.id));
  if (want.some((i) => !here.has(i))) throw new InputError("One of those recipes isn't here any more.", "recipeIds");
  const have = new Set(
    (await scope.selectFrom("cookbook_recipes").select("recipe_id").where("cookbook_id", "=", cookbookId).execute()).map(
      (l) => l.recipe_id,
    ),
  );
  const label = `Cookbook ${book.name}`;
  let added = 0;
  for (const recipeId of want) {
    if (have.has(recipeId)) continue;
    await createRow(scope, ctx, "cookbook_recipes", { id: crypto.randomUUID(), cookbook_id: cookbookId, recipe_id: recipeId }, label);
    added += 1;
  }
  return added;
}

/** The recipes on a cookbook, or on none when `cookbookId` is "none": for a report that follows the Recipes list's chip. Null = no filter. */
export async function recipesOfCookbook(scope: CompanyScope, cookbookId: string): Promise<Set<string>> {
  const links = await scope.selectFrom("cookbook_recipes").select(["cookbook_id", "recipe_id"]).execute();
  if (cookbookId !== "none") return new Set(links.filter((l) => l.cookbook_id === cookbookId).map((l) => l.recipe_id));
  const shelved = new Set(links.map((l) => l.recipe_id));
  return new Set((await scope.selectFrom("recipes").select("id").execute()).map((r) => r.id).filter((id) => !shelved.has(id)));
}
