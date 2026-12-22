import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/* Guest ordering, slice 1 (ADR 0042): the staff switch, the public menu and order door, what the kitchen then holds. */
let i: Install;
let siteId = "";
let path = "";
let dishId = "";
let soldOutId = "";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (r: Response) => (await r.json()) as any;
const get = (p: string) => i.app.request(`${BASE}${p}`);
const post = (p: string, body: unknown) =>
  i.app.request(`${BASE}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const inAnHour = () => Date.now() + 60 * 60_000;

beforeAll(async () => {
  i = await install();
  siteId = (await json(await i.call("/sites", i.owner)))[0].id;
  const water = (await json(await i.call("/ingredients", i.owner, "POST", { name: "Water" }))).id;
  const dish = async (name: string) => {
    const r = await i.call("/menu", i.owner, "POST", {
      name,
      prices: [{ channel: "takeaway", priceCents: 900, vatPercent: 6 }],
      components: [{ ingredientId: water, qty: 100, unit: "ml" }],
    });
    expect(r.status, await r.clone().text()).toBe(201);
    return (await json(r)).id as string;
  };
  dishId = await dish("Soup");
  soldOutId = await dish("Stew");
  expect((await i.call(`/menu/${soldOutId}/sold-out`, i.owner, "PUT", { soldOut: true })).status).toBe(200);
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the staff side", () => {
  it("is closed while the part is off", async () => {
    expect((await i.call("/online/pages", i.owner)).status).toBe(403);
  });

  it("lists a page per site, off, and switches it on for someone who may change settings only", async () => {
    expect((await i.call("/apps", i.owner, "PUT", { online: true })).status).toBe(200);
    const pages = await json(await i.call("/online/pages", i.owner));
    expect(pages).toHaveLength(1);
    expect(pages[0].enabled).toBe(false);
    expect((await i.call(`/online/pages/${siteId}`, i.cook, "PUT", { enabled: true })).status).toBe(403);
    const on = await json(await i.call(`/online/pages/${siteId}`, i.owner, "PUT", { enabled: true, leadMinutes: 20 }));
    expect(on.enabled).toBe(true);
    expect(on.leadMinutes).toBe(20);
    path = on.path;
    expect(path).toMatch(/^\/api\/order\/.+\..{32}$/);
    expect((await i.call(`/online/pages/${siteId}`, i.owner, "PUT", { leadMinutes: -1 })).status).toBe(400);
  });
});

describe("the public door", () => {
  it("gives the same plain 404 for an unknown address", async () => {
    expect((await get(`/api/order/nope/menu`)).status).toBe(404);
    expect((await get(`${path.slice(0, -1)}x/menu`)).status).toBe(404);
  });

  it("shows the takeaway menu with customer fields only", async () => {
    const r = await get(`${path}/menu`);
    expect(r.status).toBe(200);
    const m = await json(r);
    expect(Object.keys(m).sort()).toEqual(["currency", "leadMinutes", "menu", "site"]);
    const items = m.menu.categories.flatMap((c: { items: object[] }) => c.items);
    expect(items.map((x: { name: string }) => x.name).sort()).toEqual(["Soup", "Stew"]);
    for (const it of items) expect(Object.keys(it).sort()).toEqual(["allergens", "description", "id", "name", "priceCents", "soldOut"]);
  });

  it("books a takeout order that waits for the pickup time, and says how to find it again", async () => {
    const readyAt = Date.now() + 3 * 60 * 60_000;
    const r = await post(`${path}/orders`, { name: " Noor ", phone: "+32 470 12 34 56", readyAt, lines: [{ menuItemId: dishId, qty: 2 }] });
    expect(r.status, await r.clone().text()).toBe(201);
    const made = await json(r);
    expect(made.payStatus).toBe("at_pickup");
    expect(made.code).toMatch(/^[a-z0-9]{10}$/);
    const back = await json(await get(`${path}/orders/${made.code}`));
    expect(back).toEqual({ code: made.code, name: "Noor", readyAt, payStatus: "at_pickup" });
    const list = await json(await i.call(`/online/orders?siteId=${siteId}`, i.owner));
    expect(list).toHaveLength(1);
    const parked = await json(await i.call(`/orders/parked?siteId=${siteId}`, i.owner));
    expect(JSON.stringify(parked)).toContain("Noor");
  });

  it("refuses a sold-out dish, an unknown dish, a pickup that is too soon and a missing name", async () => {
    const lines = [{ menuItemId: soldOutId, qty: 1 }];
    const sold = await post(`${path}/orders`, { name: "A", readyAt: inAnHour(), lines });
    expect(sold.status).toBe(400);
    expect((await json(sold)).error).toContain("sold out");
    expect((await post(`${path}/orders`, { name: "A", readyAt: inAnHour(), lines: [{ menuItemId: "x", qty: 1 }] })).status).toBe(400);
    expect(
      (await post(`${path}/orders`, { name: "A", readyAt: Date.now() + 60_000, lines: [{ menuItemId: dishId, qty: 1 }] })).status,
    ).toBe(400);
    expect((await post(`${path}/orders`, { name: " ", readyAt: inAnHour(), lines: [{ menuItemId: dishId, qty: 1 }] })).status).toBe(400);
    expect((await post(`${path}/orders`, { name: "A", readyAt: inAnHour(), lines: [] })).status).toBe(400);
  });

  it("closes when the page is switched off, and a replaced address stops working", async () => {
    await i.call(`/online/pages/${siteId}`, i.owner, "PUT", { enabled: false });
    expect((await get(`${path}/menu`)).status).toBe(404);
    await i.call(`/online/pages/${siteId}`, i.owner, "PUT", { enabled: true });
    expect((await get(`${path}/menu`)).status).toBe(200);
    const fresh = await json(await i.call(`/online/pages/${siteId}/replace`, i.owner, "POST"));
    expect((await get(`${path}/menu`)).status).toBe(404);
    expect((await get(`${fresh.path}/menu`)).status).toBe(200);
    // The door stands on stock: with stock off the page and the staff routes are closed, and it opens again with stock.
    await i.call("/apps", i.owner, "PUT", { stock: false });
    expect((await get(`${fresh.path}/menu`)).status).toBe(404);
    expect((await i.call("/online/pages", i.owner)).status).toBe(403);
    await i.call("/apps", i.owner, "PUT", { stock: true });
    expect((await get(`${fresh.path}/menu`)).status).toBe(200);
    await i.call("/apps", i.owner, "PUT", { online: false });
    expect((await get(`${fresh.path}/menu`)).status).toBe(404);
  });
});

describe("a site that signs its orders at our till", () => {
  const setMode = (mode: "none" | "own_till") =>
    i.db.kysely.updateTable("sites").set({ fiscal_mode: mode }).where("id", "=", siteId).execute();
  let door = "";
  beforeAll(async () => {
    // The tests above ended with the part off and the address replaced: switch it on and read the address now.
    expect((await i.call("/apps", i.owner, "PUT", { online: true })).status).toBe(200);
    door = (await json(await i.call(`/online/pages/${siteId}/replace`, i.owner, "POST"))).path;
    expect((await i.call(`/online/pages/${siteId}`, i.owner, "PUT", { enabled: true, leadMinutes: 20 })).status).toBe(200);
  });
  const guest = async () => {
    return post(`${door}/orders`, { name: "Sam", readyAt: inAnHour() + 2 * 60 * 60_000, lines: [{ menuItemId: dishId, qty: 1 }] });
  };
  const staff = () => i.call("/orders", i.owner, "POST", { siteId, label: "Table 4", lines: [{ menuItemId: dishId, qty: 1 }] });

  it("refuses an order from the phone app and from the page, because nothing there would be signed", async () => {
    await setMode("own_till");
    try {
      const phone = await staff();
      expect(phone.status).toBe(400);
      expect((await json(phone)).error).toContain("at the till");
      const page = await guest();
      expect(page.status).toBe(400);
      expect((await json(page)).error).toContain("call them");
      // The apps ask which sites those are, so they can hide Book order there.
      const where = await json(await i.call("/orders/at-till", i.owner));
      expect(where.siteIds).toContain(siteId);
      expect(where.all).toBe(true);
    } finally {
      await setMode("none");
    }
  });

  it("lists no site as signing at the till otherwise", async () => {
    expect((await json(await i.call("/orders/at-till", i.owner))).siteIds).toEqual([]);
  });

  it("takes the same orders again once the site is not an own-till site", async () => {
    expect((await staff()).status).toBe(201);
    expect((await guest()).status).toBe(201);
  });
});
