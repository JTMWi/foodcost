import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/* Partners calling in (ADR 0049, phase 5): an owner makes a key for one partner and site; the partner reads the takeaway menu and puts
   orders in the kitchen, within the key's limits, and learns nothing else. */
let i: Install;
let siteId = "";
let partnerId = "";
let dishId = "";
let soldOutId = "";
let token = "";
let keyId = "";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = async <T = Json>(r: Response) => (await r.json()) as T;
const door = (path: string, key: string | null, method = "GET", body?: unknown) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return i.app.request(`${BASE}/api/partner/v1${path}`, {
    method,
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(text === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }),
    },
    ...(text === undefined ? {} : { body: text }),
  });
};
const later = (minutes: number) => Date.now() + minutes * 60_000;

beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 5).toString("base64")));
  siteId = (await json<{ id: string }[]>(await i.call("/sites", i.owner)))[0]!.id;
  const water = (await json(await i.call("/ingredients", i.owner, "POST", { name: "Water" }))).id;
  const dish = async (name: string) =>
    (
      await json(
        await i.call("/menu", i.owner, "POST", {
          name,
          prices: [{ channel: "takeaway", priceCents: 900, vatPercent: 6 }],
          components: [{ ingredientId: water, qty: 100, unit: "ml" }],
        }),
      )
    ).id as string;
  dishId = await dish("Soup");
  soldOutId = await dish("Stew");
  await i.call(`/menu/${soldOutId}/sold-out`, i.owner, "PUT", { soldOut: true });
  expect((await i.call("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
  const made = await i.call("/partners", i.owner, "POST", {
    name: "Order app",
    url: "https://partner.example/hook",
    events: ["order.sent"],
  });
  expect(made.status, await made.clone().text()).toBe(201);
  partnerId = (await json(made)).partner.id;
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the owner's keys", () => {
  it("are made with the password, show the token once and keep only a hash", async () => {
    const body = { siteId, label: "Web shop", ordersPerHour: 3, linesMax: 2, aheadDays: 2 };
    expect((await i.call(`/partners/${partnerId}/tokens`, i.cook, "POST", body)).status).toBe(403);
    expect((await i.call(`/partners/${partnerId}/tokens`, i.owner, "POST", { ...body, siteId: "nope" })).status).toBe(400);
    expect((await i.call(`/partners/${partnerId}/tokens`, i.owner, "POST", { ...body, ordersPerHour: 100000 })).status).toBe(400);
    const made = await json(await i.call(`/partners/${partnerId}/tokens`, i.owner, "POST", body));
    token = made.token;
    keyId = made.key.id;
    expect(token).toMatch(/^.+\..{32}$/);
    expect(made.key).toMatchObject({
      label: "Web shop",
      ordersPerHour: 3,
      linesMax: 2,
      aheadDays: 2,
      scopes: ["orders.create"],
      revoked: false,
    });
    const listed = await i.call(`/partners/${partnerId}/tokens`, i.owner);
    expect(await listed.text()).not.toContain(token.split(".")[1]);
    const row = await i.db.kysely.selectFrom("partner_tokens").selectAll().executeTakeFirstOrThrow();
    expect(JSON.stringify(row)).not.toContain(token.split(".")[1]);
  });
});

describe("the partner's door", () => {
  it("gives the same plain 401 for no key, a wrong key and a key shaped like another company's", async () => {
    // The secret is base64url, so its last character is replaced by one that alphabet never has: a replacement from the
    // alphabet would, once in 64 runs, be the character already there and make the "wrong" key the right one.
    for (const key of [null, "nope", `${token.slice(0, -1)}!`, `other.${"a".repeat(32)}`]) {
      const r = await door("/menu", key);
      expect(r.status).toBe(401);
      expect(await json(r)).toEqual({ error: "This key is not valid." });
    }
  });

  it("shows the takeaway menu with customer fields only", async () => {
    const r = await json(await door("/menu", token));
    expect(Object.keys(r).sort()).toEqual(["menu", "siteId"]);
    const items = r.menu.categories.flatMap((c: { items: object[] }) => c.items);
    expect(items.map((x: { name: string }) => x.name).sort()).toEqual(["Soup", "Stew"]);
    for (const it of items) expect(Object.keys(it).sort()).toEqual(["allergens", "description", "id", "name", "priceCents", "soldOut"]);
  });

  it("books a takeout order parked for later, once, and a resend books nothing twice", async () => {
    const order = { reference: "web-1", label: "Web 1", readyAt: later(180), lines: [{ menuItemId: dishId, qty: 2 }] };
    const r = await door("/orders", token, "POST", order);
    expect(r.status, await r.clone().text()).toBe(201);
    const made = await json(r);
    expect(made.reference).toBe("web-1");
    const again = await door("/orders", token, "POST", order);
    expect(again.status).toBe(200);
    expect(await json(again)).toEqual(made);
    const parked = await json(await i.call(`/orders/parked?siteId=${siteId}`, i.owner));
    expect(JSON.stringify(parked)).toContain("Web 1");
    expect(parked.orders).toHaveLength(1);
    expect(await json(await door("/orders/web-1", token))).toMatchObject({ reference: "web-1", state: "waiting" });
    expect((await door("/orders/unknown", token)).status).toBe(404);
  });

  it("holds to the key's limits and to the menu", async () => {
    const lines = [{ menuItemId: dishId, qty: 1 }];
    const send = (more: Json) =>
      door("/orders", token, "POST", { reference: `r-${Math.random().toString(36).slice(2, 8)}`, lines, ...more });
    expect((await send({ readyAt: later(60 * 24 * 3) })).status).toBe(400);
    expect((await send({ readyAt: Date.now() - 3_600_000 })).status).toBe(400);
    expect((await send({ lines: [lines[0], lines[0], lines[0]] })).status).toBe(400);
    expect((await send({ lines: [{ menuItemId: soldOutId, qty: 1 }] })).status).toBe(400);
    expect((await send({ lines: [{ menuItemId: "x", qty: 1 }] })).status).toBe(400);
    expect((await door("/orders", token, "POST", { lines })).status).toBe(400);
    expect((await send({ reference: "has space" })).status).toBe(400);
    expect((await send({ readyAt: later(120) })).status).toBe(201);
    expect((await send({ readyAt: later(120) })).status).toBe(201);
    const third = await send({ readyAt: later(120) });
    expect(third.status).toBe(400);
    expect((await json(third)).error).toContain("at most 3 orders an hour");
  });

  it("stops at once when the key is revoked, and when the partner is switched off", async () => {
    expect((await i.call(`/partners/${partnerId}/tokens/${keyId}`, i.owner, "DELETE")).status).toBe(200);
    expect((await door("/menu", token)).status).toBe(401);
    const second = await json(await i.call(`/partners/${partnerId}/tokens`, i.owner, "POST", { siteId, label: "Second" }));
    expect((await door("/menu", second.token)).status).toBe(200);
    await i.call(`/partners/${partnerId}`, i.owner, "PUT", { enabled: false });
    expect((await door("/menu", second.token)).status).toBe(401);
    await i.call(`/partners/${partnerId}`, i.owner, "PUT", { enabled: true });
    expect((await door("/menu", second.token)).status).toBe(200);
    expect((await i.call(`/partners/${partnerId}`, i.owner, "DELETE")).status).toBe(200);
    expect((await door("/menu", second.token)).status).toBe(401);
  });

  it("slows an address that keeps guessing", async () => {
    let slow = 0;
    for (let n = 0; n < 40; n++) if ((await door("/menu", `guess.${"b".repeat(32)}`)).status === 429) slow++;
    expect(slow).toBeGreaterThan(0);
  });
});
