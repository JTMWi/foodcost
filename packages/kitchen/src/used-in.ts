import type { CompanyScope } from "@foodcost/db";

/** One step of a route from an ingredient up to what is sold: a recipe, or a dish at the end. */
export interface UsedStep {
  kind: "recipe" | "dish";
  id: string;
  name: string;
}
/** One whole route, e.g. Cilantro → Chipotle dip → Snacks - nachos (the ingredient itself is not repeated). */
export interface UsedRoute {
  steps: UsedStep[];
}
export interface UsedIn {
  routes: UsedRoute[];
  /** True when more routes exist than `ROUTES_MAX`. */
  cut: boolean;
}

export const ROUTES_MAX = 200;

/**
 * Where an ingredient is used: every route from it through the recipes that hold it (a recipe inside a recipe
 * continues the route) to the dishes that sell it. A recipe no dish uses ends a route of its own. A group line counts
 * for the group's usual ingredient, as costing does. Archived recipes and dishes are left out, and a loop is cut.
 * `withDishes` false leaves dishes out (for someone who may not read the menu).
 */
export async function usedIn(scope: CompanyScope, ingredientId: string, opts: { withDishes: boolean }): Promise<UsedIn> {
  const groups = (await scope.selectFrom("ingredient_groups").select(["id", "default_ingredient_id"]).execute())
    .filter((g) => g.default_ingredient_id === ingredientId)
    .map((g) => g.id);
  const recipes = new Map(
    (await scope.selectFrom("recipes").select(["id", "name"]).where("archived_at", "is", null).execute()).map((r) => [r.id, r.name]),
  );
  const lines = await scope.selectFrom("recipe_lines").select(["recipe_id", "ingredient_id", "group_id", "sub_recipe_id"]).execute();
  const dishes = opts.withDishes
    ? new Map(
        (await scope.selectFrom("menu_items").select(["id", "name"]).where("archived_at", "is", null).execute()).map((m) => [m.id, m.name]),
      )
    : new Map<string, string>();
  const comps = opts.withDishes
    ? await scope.selectFrom("menu_item_components").select(["menu_item_id", "recipe_id", "ingredient_id"]).orderBy("position").execute()
    : [];

  const parents = new Map<string, Set<string>>(); // recipe -> recipes that hold it
  const dishesOf = new Map<string, Set<string>>(); // recipe -> dishes that hold it
  const add = (m: Map<string, Set<string>>, k: string, v: string) => m.set(k, (m.get(k) ?? new Set()).add(v));
  const holders = new Set<string>(); // recipes holding the ingredient itself
  for (const l of lines) {
    if (!recipes.has(l.recipe_id)) continue;
    if (l.sub_recipe_id) add(parents, l.sub_recipe_id, l.recipe_id);
    else if (l.ingredient_id === ingredientId || (l.group_id && groups.includes(l.group_id))) holders.add(l.recipe_id);
  }
  const direct = new Set<string>(); // dishes holding the ingredient on its own
  for (const c of comps) {
    if (!dishes.has(c.menu_item_id)) continue;
    if (c.recipe_id) add(dishesOf, c.recipe_id, c.menu_item_id);
    else if (c.ingredient_id === ingredientId) direct.add(c.menu_item_id);
  }

  const routes: UsedRoute[] = [];
  let cut = false;
  const push = (steps: UsedStep[]) => {
    if (routes.length >= ROUTES_MAX) cut = true;
    else routes.push({ steps });
  };
  const dish = (id: string): UsedStep => ({ kind: "dish", id, name: dishes.get(id)! });
  for (const id of [...direct].sort((a, b) => dishes.get(a)!.localeCompare(dishes.get(b)!))) push([dish(id)]);
  // Walk up from a recipe; `path` runs from the ingredient's recipe to here.
  const climb = (path: UsedStep[]) => {
    const here = path[path.length - 1]!.id;
    const up = [...(parents.get(here) ?? [])].filter((p) => !path.some((s) => s.id === p));
    const sold = [...(dishesOf.get(here) ?? [])];
    for (const d of sold) push([...path, dish(d)]);
    for (const p of up) climb([...path, { kind: "recipe", id: p, name: recipes.get(p)! }]);
    if (!up.length && !sold.length) push(path);
  };
  for (const r of holders) climb([{ kind: "recipe", id: r, name: recipes.get(r)! }]);
  routes.sort((a, b) =>
    a.steps
      .map((s) => s.name)
      .join("\u0000")
      .localeCompare(b.steps.map((s) => s.name).join("\u0000")),
  );
  return { routes, cut };
}
