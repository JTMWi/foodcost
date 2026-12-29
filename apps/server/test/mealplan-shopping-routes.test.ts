import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* The meal plan's shopping list (phase 3, John 29 Dec): worked out on every ask from the week's dishes, netted against stock, whole packs. */
let i: Install;
let siteId = "";
let flour = "";
let bread = "";
let lunch = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const monday = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};
const list = (who: string, from: string, extra = "") => i.call(`/mealplan/shopping?siteId=${siteId}&from=${from}${extra}`, who);

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  flour = (await json(await i.call("/ingredients", i.owner, "POST", { name: "Flour", pack: { priceCents: 200, qty: 1000, unit: "g" } })))
    .id;
  bread = (
    await json(
      await i.call("/recipes", i.owner, "POST", { name: "Bread", servings: 4, lines: [{ ingredientId: flour, qty: 500, unit: "g" }] }),
    )
  ).id;
  expect((await i.call("/apps", i.owner, "PUT", { mealplan: true, stock: true })).status).toBe(200);
  lunch = (await json<{ id: string; name: string }[]>(await i.call("/mealplan/slots", i.owner))).find((s) => s.name === "Lunch")!.id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the shopping list of a week", () => {
  it("adds up the recipes, leaves past days and notes out, and rounds up to whole packs", async () => {
    const d = day(1);
    const from = monday(d);
    await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: d, slotId: lunch, recipeId: bread, servings: 8 });
    await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: d, slotId: lunch, note: "Staff meal" });
    await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: day(-9), slotId: lunch, recipeId: bread, servings: 40 });
    const r = await json(await list(i.owner, from));
    expect(r.dishes).toBe(1);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ name: "Flour", unit: "g", demand: 1000, need: 1000, counted: false });
    expect(r.lines[0].picks).toMatchObject([{ packs: 1, packQty: 1000, packUnit: "g", packPriceCents: 200 }]);
    expect(r.totalCents).toBe(200);
  });

  it("takes off what the site holds, and gives rows for a spreadsheet and no prices to a cook", async () => {
    const d = day(1);
    const from = monday(d);
    await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: d, slotId: lunch, recipeId: bread, servings: 12 }); // 20 servings, 2500 g
    const loc = (await json(await i.call("/stock/locations", i.owner, "POST", { name: "Dry store", siteId }))).id;
    const item = await i.call("/stock/items", i.owner, "POST", { ingredientId: flour, unit: "g", locationIds: [loc] });
    expect(item.status).toBe(201);
    const itemId = (await json(item)).id;
    expect((await i.call("/stock/counts", i.owner, "POST", { counts: [{ itemId, locationId: loc, qty: 300 }] })).status).toBe(200);
    const r = await json(await list(i.owner, from));
    expect(r.lines[0]).toMatchObject({ demand: 2500, have: 300, need: 2200, counted: true });
    expect(r.lines[0].picks[0]).toMatchObject({ packs: 3 });

    const csv = await list(i.owner, from, "&format=csv");
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).toContain("Flour");

    const cook = await list(i.cook, from);
    expect(cook.status).toBe(200);
    const seen = await json(cook);
    expect(seen.lines[0].need).toBe(2200);
    expect(JSON.stringify(seen)).not.toMatch(/cents/i);
    expect(seen.totalCents).toBeUndefined();
  });
});
