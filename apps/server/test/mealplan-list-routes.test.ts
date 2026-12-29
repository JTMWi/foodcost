import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Saved shopping lists (phase 4, John 29 Dec): kept lines, notes, and a shopper who ticks and changes what was bought, which moves stock at once. */
let i: Install;
let siteId = "";
let flour = "";
let bread = "";
let lunch = "";
let loc = "";
let itemId = "";
let from = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const monday = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};
const uuid = () => crypto.randomUUID();
const levelOf = async () => {
  const stock = await json<{ items: { id: string; total: number }[] }>(await i.call(`/stock?site=${siteId}`, i.owner));
  return stock.items.find((x) => x.id === itemId)!.total;
};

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
  loc = (await json(await i.call("/stock/locations", i.owner, "POST", { name: "Dry store", siteId }))).id;
  itemId = (await json(await i.call("/stock/items", i.owner, "POST", { ingredientId: flour, unit: "g", locationIds: [loc] }))).id;
  const d = day(1);
  from = monday(d);
  await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: d, slotId: lunch, recipeId: bread, servings: 8 }); // 1000 g
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("saved shopping lists", () => {
  let id = "";
  let line = "";

  it("keeps the list as it was worked out, with a note", async () => {
    const made = await i.call("/mealplan/lists", i.owner, "POST", { siteId, from, note: "Market first", locationId: loc });
    expect(made.status).toBe(200);
    id = (await json(made)).id;
    const r = await json(await i.call(`/mealplan/lists/${id}`, i.owner));
    expect(r).toMatchObject({ status: "open", note: "Market first", lines: 1, ticked: 0, stockOn: true, mayShop: true, mayMake: true });
    expect(r.items[0]).toMatchObject({ name: "Flour", unit: "g", need: 1000, bought: 0, step: 1000 });
    line = r.items[0].id;
    expect(r.changes).toEqual({ added: 0, changed: 0, removed: 0 });
    expect((await json<{ id: string }[]>(await i.call(`/mealplan/lists?siteId=${siteId}`, i.owner))).map((l) => l.id)).toContain(id);
  });

  it("puts what is ticked into stock at once, and a repeated tap changes nothing", async () => {
    const event = uuid();
    const put = (bought: number, eventId = uuid()) => i.call(`/mealplan/lists/${id}/lines/${line}`, i.owner, "PUT", { bought, eventId });
    expect((await put(1000, event)).status).toBe(200);
    expect(await levelOf()).toBe(1000);
    expect((await put(1000, event)).status).toBe(200);
    expect((await put(1000)).status).toBe(200);
    expect(await levelOf()).toBe(1000);
    const r = await json(await i.call(`/mealplan/lists/${id}`, i.owner));
    expect(r).toMatchObject({ ticked: 1 });
    expect(r.items[0].bought).toBe(1000);
  });

  it("buys more or less than planned: the difference follows into stock, down as a correction", async () => {
    const put = (bought: number) => i.call(`/mealplan/lists/${id}/lines/${line}`, i.owner, "PUT", { bought, eventId: uuid() });
    expect((await put(1500)).status).toBe(200);
    expect(await levelOf()).toBe(1500);
    expect((await put(900)).status).toBe(200);
    expect(await levelOf()).toBe(900);
    const bad = await put(-1);
    expect(bad.status).toBe(400);
    expect((await put(0)).status).toBe(200);
    expect(await levelOf()).toBe(0);
    // The movements and the figures agree: the correction is a real event, not only a changed number.
    expect((await json(await i.call("/stock/reports/check", i.owner))).differences).toEqual([]);
  });

  it("lets a shopper write a note on a line, and a planner refresh and finish the list", async () => {
    expect((await i.call(`/mealplan/lists/${id}/lines/${line}`, i.owner, "PUT", { note: "The big sack" })).status).toBe(200);
    expect((await json(await i.call(`/mealplan/lists/${id}`, i.owner))).items[0].note).toBe("The big sack");
    // The plan grows by one dish: the refresh takes the new amount into the untouched line.
    await i.call("/mealplan/entries", i.owner, "POST", { siteId, day: day(1), slotId: lunch, recipeId: bread, servings: 8 });
    const before = await json(await i.call(`/mealplan/lists/${id}`, i.owner));
    expect(before.changes).toEqual({ added: 0, changed: 1, removed: 0 });
    expect(await json(await i.call(`/mealplan/lists/${id}/refresh`, i.owner, "POST"))).toEqual({ added: 0, changed: 1, removed: 0 });
    expect((await json(await i.call(`/mealplan/lists/${id}`, i.owner))).items[0].need).toBe(2000);
    expect((await i.call(`/mealplan/lists/${id}`, i.owner, "PUT", { status: "done" })).status).toBe(200);
    expect((await json(await i.call(`/mealplan/lists/${id}`, i.owner))).status).toBe("done");
  });

  it("does not let a cook make or delete a list, and leaves ticking to whoever may count stock", async () => {
    expect((await i.call("/mealplan/lists", i.cook, "POST", { siteId, from })).status).toBe(403);
    expect((await i.call(`/mealplan/lists/${id}`, i.cook, "DELETE")).status).toBe(403);
    expect((await i.call(`/mealplan/lists/${id}`, i.cook)).status).toBe(200);
    expect((await i.call(`/mealplan/lists/${id}`, i.owner, "DELETE")).status).toBe(200);
    expect((await i.call(`/mealplan/lists/${id}`, i.owner)).status).toBe(400);
  });
});
