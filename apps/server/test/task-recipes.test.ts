import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/* Tasks made from recipes (ADR 0022, stage 2): the steps and minutes come from the recipe, +10 % on the hands-on time. */
let both: Install;
let alone: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const ids: Record<string, string> = {};
type Row = Record<string, unknown>;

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

describe("a recipe planned over time", () => {
  let site: string;
  let cora: string;
  it("splits after every step that rests, and starts each part after the one before and its rest", async () => {
    const { call, owner, cook, userIds } = both;
    site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
    cora = (await json<{ id: string }>(await call("/people", owner, "POST", { name: "Cora", userId: userIds.cook }))).id;
    const made = await call("/recipes", owner, "POST", {
      name: "Ciabatta",
      servings: 4,
      lines: [],
      steps: [
        { text: "Make the poolish", handsOnMin: 10, restMin: 600 },
        { text: "Mix the dough", handsOnMin: 20, restMin: 90 },
        { text: "Shape", handsOnMin: 10 },
        { text: "Bake", restMin: 25 },
      ],
    });
    ids.ciabatta = (await json<{ id: string }>(made)).id;
    expect((await call(`/tasks/recipes/${ids.ciabatta}/plan?day=2027-01-04&start=17:00`, cook)).status).toBe(403);
    const plan = await json(await call(`/tasks/recipes/${ids.ciabatta}/plan?day=2027-01-04&start=17:00`, owner));
    expect(plan.parts.map((p: Row) => [p.title, p.from, p.to, p.handsOnMin, p.minutes, p.restAfter, p.day, p.start])).toEqual([
      // 11 min from 17:00; 10 h rest; the second part at 17:00 + 11 min + 600 min = 03:11 on the 5th
      ["Ciabatta: part 1 of 3", 0, 0, 10, 11, 600, "2027-01-04", "17:00"],
      ["Ciabatta: part 2 of 3", 1, 1, 20, 22, 90, "2027-01-05", "03:11"],
      // 03:11 + 22 min + 90 min = 05:03; shape and bake belong together, the bake step itself has no hands-on time
      ["Ciabatta: part 3 of 3", 2, 3, 10, 11, 0, "2027-01-05", "05:03"],
    ]);
  });

  it("lets the person split a recipe that says nothing about resting, after the step they choose", async () => {
    const { call, owner } = both;
    const plain = (
      await json<{ id: string }>(
        await call("/recipes", owner, "POST", {
          name: "Stew",
          servings: 4,
          lines: [],
          steps: [
            { text: "Brown", handsOnMin: 15 },
            { text: "Simmer", handsOnMin: 5 },
            { text: "Season", handsOnMin: 5 },
          ],
        }),
      )
    ).id;
    const whole = await json(await call(`/tasks/recipes/${plain}/plan`, owner));
    expect(whole.parts).toHaveLength(1);
    const split = await json(await call(`/tasks/recipes/${plain}/plan?split=1`, owner));
    expect(split.parts.map((p: Row) => [p.from, p.to, p.restAfter])).toEqual([
      [0, 0, 0],
      [1, 2, 0],
    ]);
    expect((await call(`/tasks/recipes/${plain}/plan?split=3`, owner)).status).toBe(400);
    expect((await call(`/tasks/recipes/${plain}/plan?split=0`, owner)).status).toBe(400);
  });

  it("makes one task per part and gives each to its person at its start, with the note, and reuses the part tasks next time", async () => {
    const { call, owner } = both;
    const send = () =>
      call(`/tasks/recipes/${ids.ciabatta}/plan`, owner, "POST", {
        siteId: site,
        day: "2027-01-04",
        start: "17:00",
        staff: [cora, null, cora],
        notes: ["Cover it and leave it in the cool room", "", "Oven at 250"],
      });
    const r = await send();
    expect(r.status).toBe(201);
    const { given } = await json(r);
    expect(given.map((g: Row) => [g.day, g.start])).toEqual([
      ["2027-01-04", "17:00"],
      ["2027-01-05", "03:11"],
      ["2027-01-05", "05:03"],
    ]);
    const day5 = await json(await call("/tasks/day?from=2027-01-04&to=2027-01-05", owner));
    expect(day5.tasks.map((t: Row) => [t.day, t.startMin, t.staffId === cora, t.note])).toEqual([
      ["2027-01-04", 1020, true, "Cover it and leave it in the cool room"],
      ["2027-01-05", 191, false, null],
      ["2027-01-05", 303, true, "Oven at 250"],
    ]);
    const before = (await json(await call("/tasks/library", owner))).tasks.length;
    await send();
    expect((await json(await call("/tasks/library", owner))).tasks).toHaveLength(before);
    expect((await call(`/tasks/recipes/${ids.ciabatta}/plan`, owner, "POST", { siteId: site, day: "nope", start: "17:00" })).status).toBe(
      400,
    );
    expect(
      (await call(`/tasks/recipes/${ids.ciabatta}/plan`, owner, "POST", { siteId: site, day: "2027-01-04", start: "5pm" })).status,
    ).toBe(400);
  });
});

describe("a production plan given to a person", () => {
  it("makes the recipe's task for that person, day and site, and follows the plan when it moves or is cancelled", async () => {
    const { call, owner, cook, userIds } = both;
    const site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
    const person = (await json<{ people: { id: string; name: string }[] }>(await call("/people", owner))).people[0]!.id;
    // Giving needs someone who may give tasks; a plan alone is the planners' too.
    expect(
      (await call("/stock/production", cook, "POST", { recipeId: ids.recipe, day: "2027-02-01", servings: 8, staffId: person })).status,
    ).toBe(403);
    const made = await call("/stock/production", owner, "POST", {
      recipeId: ids.recipe,
      siteId: site,
      day: "2027-02-01",
      servings: 8,
      staffId: person,
    });
    expect(made.status).toBe(201);
    const plan = await json(made);
    expect(plan).toMatchObject({ staffId: person, siteId: site, day: "2027-02-01" });
    expect(plan.assignmentId).toBeTruthy();
    const onDay = async (d: string) => (await json<{ tasks: Row[] }>(await call(`/tasks/day?from=${d}&to=${d}`, owner))).tasks;
    expect((await onDay("2027-02-01")).map((t) => [t.title, t.staffId, t.note])).toEqual([["Focaccia", person, "Make 8 servings"]]);
    // Moving the plan moves the task; the old one is gone.
    expect((await call(`/stock/production/${plan.id}`, owner, "PUT", { day: "2027-02-02" })).status).toBe(200);
    expect(await onDay("2027-02-01")).toEqual([]);
    expect((await onDay("2027-02-02")).map((t) => t.staffId)).toEqual([person]);
    // Taking the person off takes the task away; the plan stays.
    expect((await call(`/stock/production/${plan.id}`, owner, "PUT", { staffId: "" })).status).toBe(200);
    expect(await onDay("2027-02-02")).toEqual([]);
    expect((await json(await call("/stock/production?open=1", owner))).find((p: Row) => p.id === plan.id)).toMatchObject({
      staffId: null,
      assignmentId: null,
    });
    // Given again, then cancelled: the task goes with it.
    expect((await call(`/stock/production/${plan.id}`, owner, "PUT", { staffId: person })).status).toBe(200);
    expect(await onDay("2027-02-02")).toHaveLength(1);
    expect((await call(`/stock/production/${plan.id}/cancel`, owner, "POST", {})).status).toBe(200);
    expect(await onDay("2027-02-02")).toEqual([]);
    void userIds;
  });

  it("refuses to give a plan to a person where tasks are off, but still makes a plan with nobody", async () => {
    const { call, owner } = both;
    expect((await call("/apps", owner, "PUT", { tasks: false })).status).toBe(200);
    const person = (await json<{ people: { id: string }[] }>(await call("/people", owner))).people[0]!.id;
    const refused = await call("/stock/production", owner, "POST", {
      recipeId: ids.recipe,
      day: "2027-03-01",
      servings: 4,
      staffId: person,
    });
    expect(refused.status).toBe(400);
    expect(await json(refused)).toMatchObject({ error: expect.stringContaining("Tasks are switched off") });
    expect((await call("/stock/production", owner, "POST", { recipeId: ids.recipe, day: "2027-03-01", servings: 4 })).status).toBe(201);
  });
});

describe("a production plan that makes several tasks", () => {
  type Part = { from: number; to: number; staffId: string | null; day: string; start: string | null; assignmentId: string | null };
  const plans = async (open = true) =>
    json<{ id: string; recipeId: string; parts: Part[]; staffId: string | null; assignmentId: string | null }[]>(
      await both.call(`/stock/production${open ? "?open=1" : ""}`, both.owner),
    );
  const onDay = async (from: string, to = from) =>
    (
      await json<{ tasks: { title: string; staffId: string | null; startMin: number | null; day: string }[] }>(
        await both.call(`/tasks/day?from=${from}&to=${to}`, both.owner),
      )
    ).tasks;
  let site = "";
  let person = "";
  let plan = "";

  it("splits the recipe after every rest and after the step asked for, and gives each part its person, day and time", async () => {
    const { call, owner } = both;
    expect((await call("/apps", owner, "PUT", { tasks: true })).status).toBe(200);
    site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
    person = (await json<{ people: { id: string }[] }>(await call("/people", owner))).people[0]!.id;
    const made = await call("/recipes", owner, "POST", {
      name: "Brioche",
      servings: 8,
      lines: [],
      steps: [
        { text: "Mix", handsOnMin: 10, restMin: 60 },
        { text: "Shape", handsOnMin: 20 },
        { text: "Bake", handsOnMin: 5 },
      ],
    });
    ids.brioche = (await json<{ id: string }>(made)).id;
    const res = await call("/stock/production", owner, "POST", {
      recipeId: ids.brioche,
      siteId: site,
      day: "2027-04-05",
      servings: 8,
      tasks: { start: "08:00", split: [2], parts: [{ staffId: person }, { staffId: person }, {}] },
    });
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
    const made1 = await json<{ id: string; parts: Part[]; staffId: string | null; assignmentId: string | null }>(res);
    plan = made1.id;
    expect(made1.staffId).toBeNull();
    expect(made1.assignmentId).toBeNull();
    // Hands-on 10 + 10 % = 11 min, then the hour's rest: part 2 at 09:11; part 2 takes 22 min: part 3 at 09:33.
    expect(made1.parts.map((p) => [p.from, p.to, p.day, p.start, p.staffId === person])).toEqual([
      [0, 0, "2027-04-05", "08:00", true],
      [1, 1, "2027-04-05", "09:11", true],
      [2, 2, "2027-04-05", "09:33", false],
    ]);
    expect(made1.parts.every((p) => p.assignmentId)).toBe(true);
    const tasks = await onDay("2027-04-05");
    expect(tasks.map((t) => [t.title, t.startMin])).toEqual([
      ["Brioche: part 1 of 3", 480],
      ["Brioche: part 2 of 3", 551],
      ["Brioche: part 3 of 3", 573],
    ]);
  });

  it("lets a part have its own day and time instead of the suggestion", async () => {
    const { call, owner } = both;
    const res = await call(`/stock/production/${plan}`, owner, "PUT", {
      tasks: {
        start: "08:00",
        split: [2],
        parts: [{ staffId: person }, { staffId: person, day: "2027-04-06", start: "06:30" }, { staffId: person }],
      },
    });
    expect(res.status).toBe(200);
    const mine = (await plans()).find((p) => p.id === plan)!;
    expect(mine.parts.map((p) => [p.day, p.start])).toEqual([
      ["2027-04-05", "08:00"],
      ["2027-04-06", "06:30"],
      ["2027-04-05", "09:33"],
    ]);
    expect((await onDay("2027-04-05", "2027-04-06")).map((t) => [t.title, t.day, t.startMin])).toEqual([
      ["Brioche: part 1 of 3", "2027-04-05", 480],
      ["Brioche: part 3 of 3", "2027-04-05", 573],
      ["Brioche: part 2 of 3", "2027-04-06", 390],
    ]);
  });

  it("moves every part with the plan, and takes them all away when tasks are unticked or the plan is cancelled", async () => {
    const { call, owner } = both;
    expect((await call(`/stock/production/${plan}`, owner, "PUT", { day: "2027-04-07" })).status).toBe(200);
    expect((await plans()).find((p) => p.id === plan)!.parts.map((p) => p.day)).toEqual(["2027-04-07", "2027-04-08", "2027-04-07"]);
    expect(await onDay("2027-04-05")).toEqual([]);
    expect((await call(`/stock/production/${plan}`, owner, "PUT", { tasks: null })).status).toBe(200);
    expect((await plans()).find((p) => p.id === plan)!.parts).toEqual([]);
    expect(await onDay("2027-04-07", "2027-04-08")).toEqual([]);
    expect(
      (await call(`/stock/production/${plan}`, owner, "PUT", { tasks: { start: "08:00", parts: [{ staffId: person }] } })).status,
    ).toBe(200);
    expect((await onDay("2027-04-07")).length).toBeGreaterThan(0);
    expect((await call(`/stock/production/${plan}/cancel`, owner, "POST", {})).status).toBe(200);
    expect(await onDay("2027-04-07", "2027-04-09")).toEqual([]);
  });

  it("refuses wrong splits, times and days, and needs the right to give tasks", async () => {
    const { call, owner, cook } = both;
    const base = { recipeId: ids.brioche, siteId: site, day: "2027-05-03", servings: 4 };
    for (const tasks of [{ split: [3] }, { split: [0] }, { start: "5pm" }, { parts: [{}, {}, {}, {}] }, { parts: [{ day: "soon" }] }])
      expect((await call("/stock/production", owner, "POST", { ...base, tasks })).status, JSON.stringify(tasks)).toBe(400);
    // Nothing was saved by the refused tries.
    expect((await plans()).filter((p) => p.recipeId === ids.brioche && p.id !== plan)).toEqual([]);
    expect((await call("/stock/production", cook, "POST", { ...base, tasks: { start: "08:00" } })).status).toBe(403);
    expect((await call("/apps", owner, "PUT", { tasks: false })).status).toBe(200);
    expect((await call("/stock/production", owner, "POST", { ...base, tasks: { start: "08:00" } })).status).toBe(400);
    expect((await call("/apps", owner, "PUT", { tasks: true })).status).toBe(200);
  });
});
