import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

/* The menu display (ADR 0029): what a guest may see, sold out in one tap, and nothing else on the way. */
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

let menuCookie = "";
let itemId = "";
const pairMenu = async (config: object) => {
  const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
  expect((await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "Menu TV", mode: "menu", config })).status).toBe(201);
  const res = await call("/screen/pair/poll", "", "POST", { secret: p.secret });
  return cookies(res.headers);
};

describe("the menu display", () => {
  it("shows what guests may see: price with VAT, description, sold out, allergens only when known", async () => {
    const flour = (await (
      await call("/kitchen/ingredients", owner, "POST", { name: "Flour", allergens: { contains: ["gluten"], mayContain: [], diet: [] } })
    ).json()) as { id: string };
    const salt = (await (await call("/kitchen/ingredients", owner, "POST", { name: "Salt" })).json()) as { id: string };
    const make = async (name: string, category: string, ing: string, extra: object = {}) => {
      const res = await call("/kitchen/menu", owner, "POST", {
        name,
        category,
        prices: [{ channel: "dine_in", priceCents: 1450, vatPercent: 12 }],
        components: [{ ingredientId: ing, qty: 100, unit: "g" }],
        ...extra,
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };
    itemId = await make("Bread basket", "Starters", flour.id, { customerDescription: "Warm, with butter" });
    await make("Salted nuts", "Starters", salt.id);
    await make("House secret", "Mains", flour.id, { hidden: true });
    menuCookie = await pairMenu({ channel: "dine_in", categories: [] });
    const res = await call("/screen/menu", menuCookie);
    expect(res.status).toBe(200);
    const menu = (await res.json()) as {
      categories: {
        name: string;
        items: {
          name: string;
          description: string | null;
          priceCents: number | null;
          soldOut: boolean;
          allergens: { known: boolean; contains: string[] };
        }[];
      }[];
    };
    // The hidden item and its category are not there.
    expect(menu.categories.map((c) => c.name)).toEqual(["Starters"]);
    const [bread, nuts] = menu.categories[0]!.items;
    expect(bread).toMatchObject({ name: "Bread basket", description: "Warm, with butter", priceCents: 1450, soldOut: false });
    expect(bread!.allergens).toMatchObject({ known: true, contains: ["gluten"] });
    // Salt was never checked: the screen is told it is not known, never that it is free.
    expect(nuts!.allergens).toMatchObject({ known: false, contains: [] });
  });

  it("answers with customer fields only: no cost, margin, target, supplier or component", async () => {
    const text = await (await call("/screen/menu", menuCookie)).text();
    const keys = new Set([...text.matchAll(/"([A-Za-z_]+)":/g)].map((m) => m[1]));
    expect([...keys].sort()).toEqual(
      [
        "allergens",
        "categories",
        "channel",
        "contains",
        "currency",
        "description",
        "id",
        "items",
        "known",
        "mayContain",
        "name",
        "priceCents",
        "soldOut",
        "version",
      ].sort(),
    );
  });

  it("says unchanged while nothing moved, and a sold-out tap shows within the next ask", async () => {
    const first = await call("/screen/menu", menuCookie);
    const tag = first.headers.get("etag")!;
    expect(tag).toBeTruthy();
    const same = await app.request(`${BASE}/api/screen/menu`, { headers: { cookie: menuCookie, "if-none-match": tag } });
    expect(same.status).toBe(304);
    expect((await call(`/kitchen/menu/${itemId}/sold-out`, owner, "PUT", { soldOut: true })).status).toBe(200);
    const after = await app.request(`${BASE}/api/screen/menu`, { headers: { cookie: menuCookie, "if-none-match": tag } });
    expect(after.status).toBe(200);
    const menu = (await after.json()) as { categories: { items: { name: string; soldOut: boolean }[] }[] };
    expect(menu.categories[0]!.items.find((i) => i.name === "Bread basket")!.soldOut).toBe(true);
  });

  it("keeps the order of the categories the screen was given, and a price in another channel is left out", async () => {
    await call("/kitchen/menu", owner, "POST", {
      name: "Soup",
      category: "Soups",
      prices: [{ channel: "takeaway", priceCents: 600, vatPercent: 6 }],
      components: [],
    });
    const cookie = await pairMenu({ channel: "dine_in", categories: ["Soups", "Starters"] });
    const menu = (await (await call("/screen/menu", cookie)).json()) as {
      categories: { name: string; items: { priceCents: number | null }[] }[];
    };
    expect(menu.categories.map((c) => c.name)).toEqual(["Soups", "Starters"]);
    expect(menu.categories[0]!.items[0]!.priceCents).toBeNull();
  });

  it("is closed to a screen of another mode, and to a person who may not edit the menu", async () => {
    const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
    await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "Window", mode: "display", config: {} });
    const other = cookies((await call("/screen/pair/poll", "", "POST", { secret: p.secret })).headers);
    expect((await call("/screen/menu", other)).status).toBe(403);
    expect((await call("/screen/menu", "")).status).toBe(401);
    expect((await call(`/kitchen/menu/${itemId}/sold-out`, "", "PUT", { soldOut: false })).status).toBe(401);
  });
});
