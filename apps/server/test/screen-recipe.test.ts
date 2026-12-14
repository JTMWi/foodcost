import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localOf } from "@foodcost/roster";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * The recipe inside a task on a kitchen display (ADR 0029, amendment): amounts for the planned batch, a recipe inside a recipe, and
 * never a cost. The sums, by hand: the pizza is written for 8 servings and 20 are planned, so every amount is taken 2.5 times.
 * 500 ml of sauce becomes 1250 ml; the sauce makes 2 l in 4 servings, so that is 1250 / 2000 x 4 = 2.5 servings of sauce, which
 * takes 1 kg x 2.5 / 4 = 0.625 kg of tomatoes and makes 1.25 l.
 */
let both: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const today = localOf(Date.now(), "Europe/Brussels").day;
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const screen = (path: string, cookie: string, method = "GET", body?: unknown) =>
  both.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function paired(config: object): Promise<string> {
  const p = await json<{ code: string; secret: string }>(await screen("/pair", "", "POST"));
  const made = await both.call("/screens", both.owner, "POST", { code: p.code, siteId: ids.site, name: "Prep", mode: "kitchen", config });
  expect(made.status).toBe(201);
  return cookies((await screen("/pair/poll", "", "POST", { secret: p.secret })).headers);
}

beforeAll(async () => {
  both = await install();
  const { call, owner, userIds } = both;
  expect((await call("/apps", owner, "PUT", { shifts: true, tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.person = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Cora Cook", userId: userIds.cook! }))).id;
  const ingredient = async (input: object) => (await json<{ id: string }>(await call("/ingredients", owner, "POST", input))).id;
  ids.flour = await ingredient({ name: "Flour", allergens: { contains: ["gluten"], mayContain: [], diet: [] }, priceCents: 120 });
  ids.water = await ingredient({ name: "Water" });
  ids.tomatoes = await ingredient({ name: "Tomatoes" });
  const recipe = async (input: object) => {
    const r = await call("/recipes", owner, "POST", input);
    expect(r.status, await r.clone().text()).toBe(201);
    return (await json<{ id: string }>(r)).id;
  };
  ids.sauce = await recipe({
    name: "Tomato sauce",
    servings: 4,
    yield: { qty: 2, unit: "l" },
    lines: [{ ingredientId: ids.tomatoes, qty: 1, unit: "kg" }],
    steps: [{ text: "Simmer", handsOnMin: 5, restMin: 30 }],
  });
  ids.pizza = await recipe({
    name: "Pizza",
    servings: 8,
    lines: [
      { ingredientId: ids.flour, qty: 1, unit: "kg", note: "type 00" },
      { ingredientId: ids.water, qty: 600, unit: "ml" },
      { subRecipeId: ids.sauce, qty: 500, unit: "ml" },
    ],
    steps: [{ text: "Knead", handsOnMin: 10, restMin: 60 }, { text: "Top and bake" }],
  });
  ids.other = await recipe({ name: "Soup", servings: 2, lines: [{ ingredientId: ids.water, qty: 1, unit: "l" }], steps: [] });
  // A plan for 20 servings today, given to Cora: that makes the recipe's task.
  const plan = await call("/stock/production", owner, "POST", {
    recipeId: ids.pizza,
    siteId: ids.site,
    day: today,
    servings: 20,
    staffId: ids.person,
  });
  expect(plan.status, await plan.clone().text()).toBe(201);
  ids.given = (await json(plan)).assignmentId;
  // A screen lists what the lowest level sees, and a task from a recipe is "cook" until someone says otherwise.
  const library = (await json(await call("/tasks/library", owner))).tasks as { id: string; recipeId: string | null }[];
  ids.task = library.find((t) => t.recipeId === ids.pizza)!.id;
  expect((await call(`/tasks/library/${ids.task}`, owner, "PUT", { level: "staff" })).status).toBe(200);
  // And a task that comes from no recipe.
  const plain = (await json(await call("/tasks/library", owner, "POST", { title: "Sweep", level: "staff", steps: [] }))).task.id;
  ids.plain = (await json(await call("/tasks/assignments", owner, "POST", { taskId: plain, siteId: ids.site, day: today }))).id;
}, 60_000);
afterAll(async () => both.db.close());

describe("the recipe inside a task on a kitchen display", () => {
  it("gives the amounts for the planned batch, and nothing about money", async () => {
    const cookie = await paired({ shows: "tasks" });
    const answer = await json(await screen(`/tasks/${ids.given}/recipe`, cookie));
    expect(answer.fromPlan).toBe(true);
    expect(answer.part).toBeNull();
    expect(answer.recipe).toMatchObject({ id: ids.pizza, name: "Pizza", servings: 20, writtenFor: 8, makes: null, photo: null });
    expect(answer.recipe.lines.map((l: Record<string, unknown>) => [l.name, l.qty, l.unit, l.note, l.recipeId, l.servings])).toEqual([
      ["Flour", 2.5, "kg", "type 00", null, null],
      ["Water", 1500, "ml", null, null, null],
      ["Tomato sauce", 1250, "ml", null, ids.sauce, 2.5],
    ]);
    expect(answer.recipe.steps).toEqual([
      { n: 1, text: "Knead", handsOnMin: 10, restMin: 60, imageId: null },
      { n: 2, text: "Top and bake", handsOnMin: null, restMin: null, imageId: null },
    ]);
    // Flour brings gluten; water and tomatoes were never checked, so it can't be called free of anything.
    expect(answer.recipe.allergens).toEqual({ contains: ["gluten"], mayContain: [], notChecked: 2 });
    // Exactly these fields reach a screen: a new one has to be added here on purpose.
    expect(Object.keys(answer.recipe).sort()).toEqual(
      ["allergens", "id", "lines", "makes", "name", "photo", "servings", "steps", "writtenFor"].sort(),
    );
    expect(Object.keys(answer.recipe.lines[0]).sort()).toEqual(["allergens", "name", "note", "qty", "recipeId", "servings", "unit"].sort());
    expect(JSON.stringify(answer)).not.toMatch(/cents|cost|price|vendor|supplier|yieldPercent/i);
  });

  it("opens a recipe inside the recipe for the share the batch takes, and no recipe from outside it", async () => {
    const cookie = await paired({ shows: "both" });
    const sauce = await json(await screen(`/tasks/${ids.given}/recipe?recipe=${ids.sauce}&servings=2.5`, cookie));
    expect(sauce.recipe).toMatchObject({ name: "Tomato sauce", servings: 2.5, writtenFor: 4, makes: { qty: 1.25, unit: "l" } });
    expect(sauce.recipe.lines.map((l: Record<string, unknown>) => [l.name, l.qty, l.unit])).toEqual([["Tomatoes", 0.625, "kg"]]);
    expect(sauce.recipe.steps[0]).toMatchObject({ text: "Simmer", handsOnMin: 5, restMin: 30 });
    // With no amount asked, it comes as written.
    expect((await json(await screen(`/tasks/${ids.given}/recipe?recipe=${ids.sauce}`, cookie))).recipe.servings).toBe(4);
    expect((await json(await screen(`/tasks/${ids.given}/recipe?recipe=${ids.sauce}&servings=-3`, cookie))).recipe.servings).toBe(4);
    // The soup is no part of the pizza.
    expect((await screen(`/tasks/${ids.given}/recipe?recipe=${ids.other}`, cookie)).status).toBe(400);
    expect((await screen(`/tasks/${ids.given}/recipe?recipe=nope`, cookie)).status).toBe(400);
  });

  it("says there is no recipe for a task that was not made from one, and refuses what the screen may not read", async () => {
    const cookie = await paired({ shows: "tasks" });
    expect(await json(await screen(`/tasks/${ids.plain}/recipe`, cookie))).toEqual({ recipe: null });
    expect((await screen("/tasks/nope/recipe", cookie)).status).toBe(400);
    expect((await screen(`/tasks/${ids.given}/recipe`, await paired({ shows: "orders" }))).status).toBe(403);
    expect((await screen(`/tasks/${ids.given}/recipe`, "")).status).toBe(401);
    // A picture that is not one of the recipe's is not there.
    expect((await screen(`/tasks/${ids.given}/recipe-image/00000000-0000-4000-8000-000000000000`, cookie)).status).toBe(404);
  });

  it("uses the recipe as written for a task given without a plan", async () => {
    const { call, owner } = both;
    const loose = (await json(await call("/tasks/assignments", owner, "POST", { taskId: ids.task, siteId: ids.site, day: today }))).id;
    const cookie = await paired({ shows: "tasks" });
    const answer = await json(await screen(`/tasks/${loose}/recipe`, cookie));
    expect(answer.fromPlan).toBe(false);
    expect(answer.recipe).toMatchObject({ servings: 8, writtenFor: 8 });
    expect(answer.recipe.lines[0]).toMatchObject({ name: "Flour", qty: 1, unit: "kg" });
  });

  it("leaves the recipe out where food costing is switched off", async () => {
    const cookie = await paired({ shows: "tasks" });
    expect((await both.call("/apps", both.owner, "PUT", { kitchen: false })).status).toBe(200);
    expect(await json(await screen(`/tasks/${ids.given}/recipe`, cookie))).toEqual({ recipe: null });
    // The task itself still opens.
    expect((await screen(`/tasks/${ids.given}`, cookie)).status).toBe(200);
  });
});
