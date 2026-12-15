import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

/* The kitchen display's Order History (ADR 0029): sold entries without prices, and a dish a guest sent back. */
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

const today = new Date().toISOString().slice(0, 10);
let kitchen = "";
let soup = "";
let soldId = "";

const pairKitchen = async () => {
  const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
  expect((await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "Pass", mode: "kitchen", config: {} })).status).toBe(
    201,
  );
  return cookies((await call("/screen/pair/poll", "", "POST", { secret: p.secret })).headers);
};

describe("order history", () => {
  it("lists today's sold entries on the kitchen screen with no price, total or payment", async () => {
    const leek = (await (await call("/kitchen/ingredients", owner, "POST", { name: "Leek" })).json()) as { id: string };
    soup = (
      (await (
        await call("/kitchen/menu", owner, "POST", {
          name: "Leek soup",
          prices: [{ channel: "dine_in", priceCents: 600, vatPercent: 6 }],
          components: [{ ingredientId: leek.id, qty: 250, unit: "g" }],
        })
      ).json()) as { id: string }
    ).id;
    soldId = crypto.randomUUID();
    const made = await call("/kitchen/stock/used", owner, "POST", { kind: "sold", menuItemId: soup, qty: 3, eventId: soldId, siteId });
    expect(made.status).toBe(201);
    kitchen = await pairKitchen();
    const res = await call("/screen/orders", kitchen);
    expect(res.status).toBe(200);
    const text = await res.text();
    const list = JSON.parse(text) as { orders: { id: string; name: string; qty: number; sentBackQty: number }[] };
    expect(list.orders.map((o) => [o.name, o.qty, o.sentBackQty])).toEqual([["Leek soup", 3, 0]]);
    expect(text).not.toMatch(/price|cents|total|payment|"by"|userId/i);
  });

  it("marks a dish sent back from the kitchen screen and shows it on the entry", async () => {
    const res = await call(`/screen/orders/${soldId}/sent-back`, kitchen, "POST", { qty: 1, eventId: crypto.randomUUID() });
    expect(res.status).toBe(201);
    const list = (await (await call("/screen/orders", kitchen)).json()) as { orders: { sentBackQty: number; sentBackAt: number | null }[] };
    expect(list.orders[0]).toMatchObject({ sentBackQty: 1 });
    expect(list.orders[0]!.sentBackAt).toBeGreaterThan(0);
  });

  it("refuses more than was sold, and says so in words", async () => {
    const res = await call(`/screen/orders/${soldId}/sent-back`, kitchen, "POST", { qty: 5 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/left to send back/);
  });

  it("lets a person with the order switches do the same in the app, and names who sold it", async () => {
    const list = (await (await call("/kitchen/orders/history", owner)).json()) as {
      name: string;
      by: string | null;
      sentBackQty: number;
    }[];
    expect(list[0]).toMatchObject({ name: "Leek soup", by: "Olga Owner", sentBackQty: 1 });
    expect((await call(`/kitchen/orders/${soldId}/sent-back`, owner, "POST", {})).status).toBe(201);
    const after = (await (await call("/kitchen/orders/history", owner)).json()) as { sentBackQty: number }[];
    expect(after[0]!.sentBackQty).toBe(3);
    const waste = (await (await call(`/kitchen/stock/reports/waste?from=${today}&to=${today}`, owner)).json()) as unknown;
    expect(JSON.stringify(waste)).toMatch(/Sent back by a guest/);
  });

  it("refuses a kitchen screen of another site", async () => {
    const made = await call("/kitchen/sites", owner, "POST", { name: "Second" });
    expect(made.status).toBe(201);
    const second = ((await made.json()) as { id: string }).id;
    const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
    await call("/kitchen/screens", owner, "POST", { code: p.code, siteId: second, name: "Other pass", mode: "kitchen", config: {} });
    const other = cookies((await call("/screen/pair/poll", "", "POST", { secret: p.secret })).headers);
    const fresh = crypto.randomUUID();
    await call("/kitchen/stock/used", owner, "POST", { kind: "sold", menuItemId: soup, qty: 2, eventId: fresh, siteId });
    expect(((await (await call("/screen/orders", other)).json()) as { orders: unknown[] }).orders).toEqual([]);
    const res = await call(`/screen/orders/${fresh}/sent-back`, other, "POST", { qty: 1, eventId: crypto.randomUUID() });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/isn't on the list/);
    // The screen of the site that sold it still can.
    expect((await call(`/screen/orders/${fresh}/sent-back`, kitchen, "POST", { qty: 1, eventId: crypto.randomUUID() })).status).toBe(201);
  });

  it("is closed to other modes and to anyone not signed in", async () => {
    const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
    await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "Window", mode: "display", config: {} });
    const other = cookies((await call("/screen/pair/poll", "", "POST", { secret: p.secret })).headers);
    expect((await call("/screen/orders", other)).status).toBe(403);
    expect((await call(`/screen/orders/${soldId}/sent-back`, other, "POST", {})).status).toBe(403);
    expect((await call("/screen/orders", "")).status).toBe(401);
    expect((await call("/kitchen/orders/history", "")).status).toBe(401);
  });
});
