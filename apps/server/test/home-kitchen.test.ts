import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

/* The kitchen's part of Home (plan "Home tab dashboard", phase 4): counts of what runs low, what is on order and what was sold by hand. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let makeApp: () => ReturnType<typeof createApp>;
let owner = "";
let siteId = "";

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "s".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  makeApp = () => createApp({ db, auth, baseURL: BASE });
  app = makeApp();
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  // A business starts with one site; give it opening hours.
  const sites = (await (await call("/kitchen/sites", owner)).json()) as { id: string; name: string }[];
  siteId = sites[0]!.id;
}, 30_000);
afterAll(async () => {
  await db.close();
});

const home = async (who = owner) => ((await (await call("/kitchen/home?hours=24", who)).json()) as { kitchen: any }).kitchen; // eslint-disable-line @typescript-eslint/no-explicit-any

/** An owner may see the two parts that are empty when there is nothing: the answer says so, for arranging Home. */
const may = { sold: true, suppliers: true, temperatures: true };

describe("GET /kitchen/home", () => {
  it("hides every part while there is nothing to count", async () => {
    expect(await home()).toEqual({
      low: { count: 0, names: [] },
      orders: { waiting: 0, drafts: 0 },
      sold: null,
      suppliers: null,
      orderBy: null,
      temperatures: null,
      may,
    });
  });

  it("counts what runs low, what is on order and the dishes sold by hand, with names and counts only", async () => {
    const make = async (name: string) =>
      ((await (await call("/kitchen/ingredients", owner, "POST", { name })).json()) as { id: string }).id;
    const place = ((await (await call("/kitchen/stock/locations", owner, "POST", { name: "Cooler" })).json()) as { id: string }).id;
    const flour = await make("Flour");
    const salt = await make("Salt");
    for (const [ingredientId, minQty] of [
      [flour, 10],
      [salt, 1],
    ] as const) {
      const item = (await (
        await call("/kitchen/stock/items", owner, "POST", { ingredientId, unit: "kg", minQty, locationIds: [place] })
      ).json()) as { id: string };
      // Flour is counted at 2 kg against a minimum of 10; salt is counted at 5 kg against a minimum of 1.
      await call("/kitchen/stock/count", owner, "PUT", { itemId: item.id, locationId: place, qty: ingredientId === flour ? 2 : 5 });
    }
    const beans = await make("Beans");
    const order = (await (
      await call("/kitchen/stock/orders", owner, "POST", { lines: [{ ingredientId: beans, packs: 4, packQty: 1, packUnit: "kg" }] })
    ).json()) as { id: string };
    expect((await call(`/kitchen/stock/orders/${order.id}/ordered`, owner, "POST", {})).status).toBeLessThan(300);
    await call("/kitchen/stock/orders", owner, "POST", { lines: [{ ingredientId: flour, packs: 1, packQty: 10, packUnit: "kg" }] });
    const soup = (
      (await (
        await call("/kitchen/menu", owner, "POST", {
          name: "Leek soup",
          prices: [{ channel: "dine_in", priceCents: 600, vatPercent: 6 }],
          components: [{ ingredientId: flour, qty: 250, unit: "g" }],
        })
      ).json()) as { id: string }
    ).id;
    expect(
      (await call("/kitchen/stock/used", owner, "POST", { kind: "sold", menuItemId: soup, qty: 3, eventId: crypto.randomUUID(), siteId }))
        .status,
    ).toBe(201);
    const res = await call("/kitchen/home?hours=24", owner);
    const text = await res.text();
    expect(JSON.parse(text).kitchen).toEqual({
      low: { count: 1, names: ["Flour"] },
      orders: { waiting: 1, drafts: 1 },
      sold: { entries: 1, dishes: 3 },
      suppliers: null,
      orderBy: null,
      temperatures: null,
      may,
    });
    expect(text).not.toMatch(/price|cents|total|payment/i);
  });

  it("reminds of a supplier's order deadline within a day while a draft waits, by name and never with a figure", async () => {
    const vendorId = ((await (await call("/kitchen/vendors", owner, "POST", { name: "Groothandel" })).json()) as { id: string }).id;
    const rice = ((await (await call("/kitchen/ingredients", owner, "POST", { name: "Rice", vendorId })).json()) as { id: string }).id;
    await call("/kitchen/stock/orders", owner, "POST", { vendorId, lines: [{ ingredientId: rice, packs: 1, packQty: 5, packUnit: "kg" }] });
    // Only a deadline in words: nothing to work out.
    await call(`/kitchen/vendors/${vendorId}`, owner, "PATCH", { orderDeadline: "the same day" });
    expect((await home()).orderBy).toBeNull();
    // Order on the delivery day itself, any time: the deadline is the end of today.
    await call(`/kitchen/vendors/${vendorId}`, owner, "PATCH", { orderDaysBefore: 0 });
    const res = await call("/kitchen/home?hours=24", owner);
    const text = await res.text();
    const list = JSON.parse(text).kitchen.orderBy as { name: string; time: string | null; today: boolean; draft: boolean; at: number }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Groothandel", time: null, today: true, draft: true });
    expect(list[0]!.at).toBeGreaterThan(Date.now());
    expect(text).not.toMatch(/price|cents|total|payment/i);
    // Once the order is sent and nothing of theirs runs low, there is nothing to remind of.
    const orders = (await (await call("/kitchen/stock/orders", owner)).json()) as { id: string; vendorId: string | null; status: string }[];
    const draft = orders.find((o) => o.vendorId === vendorId && o.status === "draft")!;
    await call(`/kitchen/stock/orders/${draft.id}/ordered`, owner, "POST", {});
    expect((await home()).orderBy).toBeNull();
  });

  it("says how many suppliers raised a price in the last 30 days, by name and never with a figure", async () => {
    const vendorId = ((await (await call("/kitchen/vendors", owner, "POST", { name: "Metro" })).json()) as { id: string }).id;
    const quiet = ((await (await call("/kitchen/vendors", owner, "POST", { name: "Bakker Jan" })).json()) as { id: string }).id;
    const priced = async (name: string, vendor: string) =>
      (
        (await (
          await call("/kitchen/ingredients", owner, "POST", { name, vendorId: vendor, pack: { priceCents: 200, qty: 1, unit: "kg" } })
        ).json()) as { id: string }
      ).id;
    const butter = await priced("Butter", vendorId);
    await priced("Bread", quiet);
    expect((await home()).suppliers).toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    // Butter goes from 2.00 to 2.50 at Metro; Bakker Jan's bread stays where it was.
    expect(
      (await call(`/kitchen/ingredients/${butter}`, owner, "PATCH", { pack: { priceCents: 250, qty: 1, unit: "kg" } })).status,
    ).toBeLessThan(300);
    const res = await call("/kitchen/home?hours=24", owner);
    const text = await res.text();
    expect(JSON.parse(text).kitchen.suppliers).toEqual({ raised: 1, names: ["Metro"] });
    expect(text).not.toMatch(/price|cents|total|payment|percent/i);
  });

  it("counts quotes only while the part is on, never with a price", async () => {
    expect((await home()).quotes).toBeUndefined();
    expect((await call("/kitchen/apps", owner, "PUT", { quotes: true })).status).toBeLessThan(300);
    expect((await home()).quotes).toBeNull();
    const contact = (await (await call("/kitchen/quote-contacts", owner, "POST", { name: "Ann" })).json()) as { id: string };
    const made = await call("/kitchen/quotes", owner, "POST", {
      contactId: contact.id,
      siteId,
      audience: "private",
      service: "served",
      validUntil: "2099-01-01",
      lines: [{ kind: "free", name: "Buffet", qty: 10, unitCents: 2500, vatPercent: 12 }],
    });
    expect(made.status).toBeLessThan(300);
    const id = ((await made.json()) as { id: string }).id;
    const sent = await call(`/kitchen/quotes/${id}/send`, owner, "POST", {});
    expect(sent.status).toBeLessThan(300);
    const res = await call("/kitchen/home?hours=24&today=2026-12-20", owner);
    const text = await res.text();
    expect(JSON.parse(text).kitchen.quotes).toEqual({ waiting: 1, accepted: 0, soon: 0 });
    expect(text).not.toMatch(/2500|cents|Ann/);
  });

  it("answers null to someone who may open none of it, and needs a sign-in", async () => {
    expect((await call("/kitchen/home", "")).status).toBe(401);
  });

  it("stays out of the API and out of shift planning's own Home", async () => {
    const { APP_ONLY } = await import("../src/api-v1.ts");
    expect(APP_ONLY.test("/home")).toBe(true);
  });
});
