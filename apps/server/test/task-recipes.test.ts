import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/* Tasks made from recipes (ADR 0022, stage 2): the steps and minutes come from the recipe, +10 % on the hands-on time. */
let both: Install;
let alone: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const ids: Record<string, string> = {};

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  expect((await call("/apps", owner, "PUT", { shifts: true, tasks: true })).status).toBe(200);
  const made = await call("/recipes", owner, "POST", {
    name: "Focaccia",
    servings: 8,
    lines: [],
    steps: [
      { text: "Mix the dough", handsOnMin: 10, restMin: 60 },
      { text: "Shape and dimple", handsOnMin: 5 },
      { text: "Bake", restMin: 25 },
    ],
  });
  expect(made.status).toBe(201);
  ids.recipe = (await json<{ id: string }>(made)).id;
  alone = await install("shifts");
  await alone.call("/apps", alone.owner, "PUT", { tasks: true });
}, 60_000);
afterAll(async () => {
  await both.db.close();
  await alone.db.close();
});

describe("tasks from recipes", () => {
  it("keeps the minutes of a step and refuses nonsense", async () => {
    const { call, owner } = both;
    const r = await json<{ steps: { handsOnMin?: number; restMin?: number }[] }>(await call(`/recipes/${ids.recipe}`, owner));
    expect(r.steps.map((s) => [s.handsOnMin, s.restMin])).toEqual([
      [10, 60],
      [5, undefined],
      [undefined, 25],
    ]);
    const bad = await call("/recipes", owner, "POST", { name: "Bad", servings: 1, lines: [], steps: [{ text: "x", handsOnMin: 2.5 }] });
    expect(bad.status).toBe(400);
  });

  it("lists recipes with their minutes, and makes a task of 15 hands-on minutes plus 10 % (17 min), resting left out", async () => {
    const { call, owner, cook } = both;
    expect(await json(await call("/tasks/recipes", owner))).toMatchObject({
      recipes: [{ id: ids.recipe, name: "Focaccia", steps: 3, handsOnMin: 15, restMin: 85, taskId: null }],
    });
    // Making tasks is for planners.
    expect((await call("/tasks/recipes", cook)).status).toBe(403);
    expect((await call("/tasks/library/from-recipe", cook, "POST", { recipeId: ids.recipe })).status).toBe(403);
    const made = await call("/tasks/library/from-recipe", owner, "POST", { recipeId: ids.recipe });
    expect(made.status).toBe(201);
    const { task } = await json(made);
    expect(task).toMatchObject({ title: "Focaccia", minutes: 17, recipeId: ids.recipe, level: "cook" });
    expect(task.steps.map((s: { text: string }) => s.text)).toEqual(["Mix the dough", "Shape and dimple", "Bake"]);
    ids.task = task.id;
    expect((await json(await call("/tasks/recipes", owner))).recipes[0].taskId).toBe(task.id);
  });

  it("brings the same task up to date when the recipe changes, keeping the steps' ids", async () => {
    const { call, owner } = both;
    const before = (await json(await call(`/tasks/library`, owner))).tasks[0].steps.map((s: { id: string }) => s.id);
    const put = await call(`/recipes/${ids.recipe}`, owner, "PUT", {
      name: "Focaccia",
      servings: 8,
      lines: [],
      steps: [
        { text: "Mix the dough well", handsOnMin: 20 },
        { text: "Shape and dimple", handsOnMin: 5 },
      ],
    });
    expect(put.status).toBe(200);
    const again = await call("/tasks/library/from-recipe", owner, "POST", { recipeId: ids.recipe });
    expect(again.status).toBe(200);
    const { task, made } = await json(again);
    expect(made).toBe(false);
    expect(task.id).toBe(ids.task);
    expect(task.minutes).toBe(28);
    expect(task.steps.map((s: { id: string; text: string }) => [s.id, s.text])).toEqual([
      [before[0], "Mix the dough well"],
      [before[1], "Shape and dimple"],
    ]);
    expect((await json(await call("/tasks/library", owner))).tasks).toHaveLength(1);
  });

  it("says so for a missing recipe, and has nothing to offer where food costing is off", async () => {
    const { call, owner } = both;
    expect((await call("/tasks/library/from-recipe", owner, "POST", { recipeId: "nope" })).status).toBe(400);
    expect((await call("/tasks/library/from-recipe", owner, "POST", {})).status).toBe(400);
    const off = await alone.call("/tasks/library/from-recipe", alone.owner, "POST", { recipeId: ids.recipe });
    expect(off.status).toBe(400);
    expect(await json(off)).toMatchObject({ error: expect.stringContaining("Food costing is switched off") });
    expect((await json(await alone.call("/tasks/recipes", alone.owner))).recipes).toEqual([]);
  });
});
