import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* The meal plan over the routes (John, 29 Dec): a switch of its own on food costing, a week at a time, costs only for readers of costs. */
let i: Install;
let siteId = "";
let soup = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const MON = "2026-12-28";

beforeAll(async () => {
  i = await install();
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  const flour = await json(
    await i.call("/ingredients", i.owner, "POST", { name: "Flour", pack: { priceCents: 200, qty: 1000, unit: "g" } }),
  );
  soup = (
    await json(
      await i.call("/recipes", i.owner, "POST", {
        name: "Bread",
        servings: 4,
        lines: [{ ingredientId: flour.id, qty: 500, unit: "g" }],
      }),
    )
  ).id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const week = async (who: string, day = MON) => json(await i.call(`/mealplan/week?siteId=${siteId}&from=${day}`, who));

describe("the meal plan routes", () => {
  it("belong to the meal plan switch, which stands on food costing and starts off", async () => {
    expect(appsOfPath("/mealplan/week")).toEqual(["mealplan"]);
    const off = await i.call(`/mealplan/week?siteId=${siteId}&from=${MON}`, i.owner);
    expect(off.status).toBe(403);
    expect((await json(off)).appOff).toBe("mealplan");
    expect((await i.call("/apps", i.owner, "PUT", { mealplan: true })).status).toBe(200);
    expect((await i.call(`/mealplan/week?siteId=${siteId}&from=${MON}`, i.owner)).status).toBe(200);
    expect((await i.call("/apps", i.owner, "PUT", { kitchen: false, shifts: true })).status).toBe(200);
    expect((await i.call(`/mealplan/week?siteId=${siteId}&from=${MON}`, i.owner)).status).toBe(403);
    expect((await i.call("/apps", i.owner, "PUT", { kitchen: true })).status).toBe(200);
  });

  it("starts with Lunch and Dinner, plans a recipe and a note, and answers the cost and allergens of each day", async () => {
    const first = await week(i.owner);
    expect(first.slots.map((s: { name: string }) => s.name)).toEqual(["Lunch", "Dinner"]);
    expect(first.days).toHaveLength(7);
    const lunch = first.slots[0].id;
    const made = await i.call("/mealplan/entries", i.owner, "POST", {
      siteId,
      day: "2026-12-29",
      slotId: lunch,
      recipeId: soup,
      servings: 8,
    });
    expect(made.status).toBe(201);
    await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: "2026-12-29", slotId: lunch, note: "Fruit bowls", servings: 8 });
    const w = await week(i.owner, "2026-12-31");
    expect(w.from).toBe(MON);
    expect(w.entries).toHaveLength(2);
    // 500 g of flour at 200 cents a kilo is 100 cents for four servings: 25 cents a serving, 8 servings 200 cents.
    expect(w.entries[0]).toMatchObject({ recipeName: "Bread", servings: 8, costCents: 200 });
    expect(w.days.find((d: { day: string }) => d.day === "2026-12-29")).toMatchObject({ dishes: 2, costCents: 200 });
    expect(w.costCents).toBe(200);
    // Nobody has checked the flour for allergens, so the day cannot be called free of anything.
    expect(w.days.find((d: { day: string }) => d.day === "2026-12-29").allergens.notChecked).toBe(true);
  });

  it("moves, changes, copies and takes away, and each step can be undone", async () => {
    const w = await week(i.owner);
    const entry = w.entries[0];
    const moved = await json(await i.call(`/mealplan/entries/${entry.id}`, i.owner, "PUT", { day: "2026-12-30", slotId: w.slots[1].id }));
    expect((await week(i.owner)).entries.find((e: { id: string }) => e.id === entry.id)).toMatchObject({ day: "2026-12-30" });
    expect((await i.call(`/history/${moved.batchId}/undo`, i.owner, "POST")).status).toBe(200);
    expect((await week(i.owner)).entries.find((e: { id: string }) => e.id === entry.id)).toMatchObject({ day: "2026-12-29" });
    const copied = await json(await i.call("/mealplan/copy-week", i.owner, "POST", { siteId, from: MON, to: "2027-01-04" }));
    expect(copied.added).toBe(2);
    expect((await json(await i.call("/mealplan/copy-week", i.owner, "POST", { siteId, from: MON, to: "2027-01-04" }))).added).toBe(0);
    expect((await week(i.owner, "2027-01-04")).entries).toHaveLength(2);
    const gone = await i.call(`/mealplan/entries/${entry.id}`, i.owner, "DELETE");
    expect(gone.status).toBe(200);
    expect((await i.call(`/mealplan/entries/${entry.id}`, i.owner, "DELETE")).status).toBe(404);
    expect((await i.call(`/history/${(await json(gone)).batchId}/undo`, i.owner, "POST")).status).toBe(200);
  });

  it("refuses a wrong body with the field, and takes a meal away only when it is empty", async () => {
    const w = await week(i.owner);
    const lunch = w.slots[0].id;
    const bad = await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: "nope", slotId: lunch, recipeId: soup });
    expect(bad.status).toBe(400);
    expect((await json(bad)).field).toBe("day");
    expect((await i.call(`/mealplan/slots/${lunch}`, i.owner, "DELETE")).status).toBe(400);
    const brunch = (await json(await i.call("/mealplan/slots", i.owner, "POST", { name: "Brunch" }))).id;
    expect((await i.call(`/mealplan/slots/${brunch}`, i.owner, "PUT", { name: "Late lunch" })).status).toBe(200);
    expect((await i.call(`/mealplan/slots/${brunch}`, i.owner, "DELETE")).status).toBe(200);
  });

  it("is written by managers, read by cooks without any cost, and closed to others", async () => {
    expect(
      (
        await i.call("/mealplan/entries", i.manager, "POST", {
          siteId,
          day: MON,
          slotId: (await week(i.owner)).slots[0].id,
          note: "Soup of the day",
        })
      ).status,
    ).toBe(201);
    for (const who of [i.cook, i.chef, i.help, i.viewer])
      expect((await i.call(`/mealplan/week?siteId=${siteId}&from=${MON}`, who)).status).toBe(200);
    for (const who of [i.cook, i.chef, i.help]) {
      const seen = await week(who, "2026-12-29");
      expect(seen.entries.length).toBeGreaterThan(0);
      expect(JSON.stringify(seen)).not.toMatch(/cost/i);
      expect((await i.call("/mealplan/entries", who, "POST", { siteId, day: MON, slotId: seen.slots[0].id, note: "x" })).status).toBe(403);
    }
    expect(
      (await i.call("/mealplan/entries", i.viewer, "POST", { siteId, day: MON, slotId: (await week(i.owner)).slots[0].id, note: "x" }))
        .status,
    ).toBe(403);
  });
});
