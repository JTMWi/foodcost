import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* The meal plan's button (phase 2, John 29 Dec): one planned batch per recipe and day, made once, never for a past day, never by itself. */
let i: Install;
let siteId = "";
let bread = "";
let lunch = "";
let dinner = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const monday = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};
const add = (d: string, slotId: string, servings: number, recipeId = bread) =>
  i.call("/mealplan/entries", i.owner, "POST", { siteId, day: d, slotId, recipeId, servings });

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  const flour = await json(
    await i.call("/ingredients", i.owner, "POST", { name: "Flour", pack: { priceCents: 200, qty: 1000, unit: "g" } }),
  );
  bread = (
    await json(
      await i.call("/recipes", i.owner, "POST", { name: "Bread", servings: 4, lines: [{ ingredientId: flour.id, qty: 500, unit: "g" }] }),
    )
  ).id;
  expect((await i.call("/apps", i.owner, "PUT", { mealplan: true, stock: true })).status).toBe(200);
  const slots = await json<{ id: string; name: string }[]>(await i.call("/mealplan/slots", i.owner));
  lunch = slots.find((s) => s.name === "Lunch")!.id;
  dinner = slots.find((s) => s.name === "Dinner")!.id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("turning a week of the meal plan into planned batches", () => {
  it("adds up a recipe per day, leaves past days alone, and makes nothing twice", async () => {
    const d = day(1);
    const from = monday(d);
    expect((await add(d, lunch, 10)).status).toBe(201);
    expect((await add(d, dinner, 6)).status).toBe(201);
    await add(day(-3), lunch, 4); // a past day: never made

    const seen = await json(await i.call(`/mealplan/work?siteId=${siteId}&from=${monday(day(-3))}`, i.owner));
    expect(seen.may).toBe(true);

    const before = await json(await i.call(`/mealplan/work?siteId=${siteId}&from=${from}`, i.owner));
    expect(before.plans).toEqual([{ day: d, recipeId: bread, name: "Bread", servings: 16 }]);
    expect((await json<unknown[]>(await i.call("/stock/production", i.owner))).length).toBe(0);

    const made = await json(await i.call("/mealplan/work", i.owner, "POST", { siteId, from }));
    expect(made.made).toBe(1);
    const plans = await json<{ day: string; servings: number; recipeName: string }[]>(await i.call("/stock/production", i.owner));
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ day: d, servings: 16, recipeName: "Bread" });

    expect((await json(await i.call("/mealplan/work", i.owner, "POST", { siteId, from }))).made).toBe(0);
    expect((await json<unknown[]>(await i.call("/stock/production", i.owner))).length).toBe(1);

    // A dish added afterwards is made by the next press, and only that dish.
    await add(d, dinner, 3);
    expect((await json(await i.call("/mealplan/work", i.owner, "POST", { siteId, from }))).made).toBe(1);
    const after = await json<{ servings: number }[]>(await i.call("/stock/production", i.owner));
    expect(after.map((p) => p.servings).sort((a, b) => a - b)).toEqual([3, 16]);
  });

  it("is for those who plan and set up stock, and needs Stock on", async () => {
    const from = monday(day(1));
    const cook = await i.call(`/mealplan/work?siteId=${siteId}&from=${from}`, i.cook);
    expect(cook.status).toBe(200);
    expect((await i.call("/mealplan/work", i.cook, "POST", { siteId, from })).status).toBe(403);
    expect((await i.call("/apps", i.owner, "PUT", { stock: false })).status).toBe(200);
    const off = await json(await i.call(`/mealplan/work?siteId=${siteId}&from=${from}`, i.owner));
    expect(off.may).toBe(false);
    const refused = await i.call("/mealplan/work", i.owner, "POST", { siteId, from });
    expect(refused.status).toBe(400);
    expect((await json(refused)).error).toContain("Switch Stock on");
  });
});
