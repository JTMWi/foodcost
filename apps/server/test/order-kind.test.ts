import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, install, type Install } from "./shift-install.ts";

/* Dine in or takeout, and the number of guests, on a booked order: both optional, checked, and shown on a kitchen display's ticket. */
let both: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const screen = (path: string, cookie: string, method = "GET", body?: unknown) =>
  both.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function paired(): Promise<string> {
  const p = await json<{ code: string; secret: string }>(await screen("/pair", "", "POST"));
  const made = await both.call("/screens", both.owner, "POST", {
    code: p.code,
    siteId: ids.site,
    name: "Screen",
    mode: "kitchen",
    config: {},
  });
  expect(made.status).toBe(201);
  return cookies((await screen("/pair/poll", "", "POST", { secret: p.secret })).headers);
}
beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  expect((await call("/apps", owner, "PUT", { shifts: true, tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const water = (await json<{ id: string }>(await call("/ingredients", owner, "POST", { name: "Water" }))).id;
  const made = await call("/menu", owner, "POST", {
    name: "Penne",
    category: "Pasta",
    prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
    components: [{ ingredientId: water, qty: 100, unit: "ml" }],
  });
  ids.penne = (await json<{ id: string }>(made)).id;
  ids.tv = await paired();
}, 60_000);
afterAll(async () => both.db.close());

const book = (extra: Record<string, unknown>) =>
  both.call("/orders", both.owner, "POST", { siteId: ids.site, label: "T1", lines: [{ menuItemId: ids.penne }], ...extra });

describe("the kind and the guests of an order", () => {
  it("are optional, kept as sent, and shown on the ticket", async () => {
    const plain = await json(await book({}));
    const full = await json(await book({ kind: "takeout", guests: 4 }));
    const tickets = (
      await json<{ orders: { id: string; kind: string | null; guests: number | null }[] }>(await screen("/tickets", ids.tv!))
    ).orders;
    expect(tickets.find((o) => o.id === plain.id)).toMatchObject({ kind: null, guests: null });
    expect(tickets.find((o) => o.id === full.id)).toMatchObject({ kind: "takeout", guests: 4 });
  });

  it("are refused when they make no sense", async () => {
    for (const bad of [{ kind: "delivery" }, { guests: 0 }, { guests: 100 }, { guests: 2.5 }, { guests: "4" }]) {
      expect((await book(bad)).status).toBe(400);
    }
  });
});
