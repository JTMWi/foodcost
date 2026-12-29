import { beforeAll, describe, expect, it } from "vitest";
import { install, type Install } from "./shift-install.ts";

/*
 * A dish's daily limit (migration 0115): an order that would take the dish past the limit is refused, with what is left; open orders
 * count; the quick route changes the limit and corrects today's count; a till's order is never refused.
 */
let both: Install;
let siteId = "";
let soup = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const book = (qty: number) => both.call("/orders", both.owner, "POST", { siteId, label: `T${qty}`, lines: [{ menuItemId: soup, qty }] });
const dish = async () =>
  json<{ dailyLimit: number | null; soldToday: number | null; limitReached: boolean }>(
    await both.call(`/menu/${soup}?siteId=${siteId}`, both.owner),
  );

beforeAll(async () => {
  both = await install();
  siteId = (await json<{ id: string }[]>(await both.call("/sites", both.owner)))[0]!.id;
  const made = await both.call("/menu", both.owner, "POST", {
    name: "Soup",
    prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
    components: [],
    dailyLimit: 3,
  });
  expect(made.status).toBe(201);
  soup = (await json<{ id: string }>(made)).id;
});

describe("blocking at the daily limit", () => {
  it("counts dishes on open orders and refuses what would pass the limit", async () => {
    expect((await book(2)).status).toBe(201);
    expect(await dish()).toMatchObject({ soldToday: 2, limitReached: false });
    const over = await book(2);
    expect(over.status).toBe(400);
    expect((await json<{ error: string }>(over)).error).toBe("Soup: only 1 left today.");
    expect((await book(1)).status).toBe(201);
    const full = await book(1);
    expect(full.status).toBe(400);
    expect((await json<{ error: string }>(full)).error).toBe("Soup is sold out for today.");
    expect(await dish()).toMatchObject({ soldToday: 3, limitReached: true });
  });

  it("changes the limit and corrects the count in one quick save", async () => {
    const r = await both.call(`/menu/${soup}/daily-limit`, both.owner, "PUT", { dailyLimit: 10, sold: 5, siteId });
    expect(r.status).toBe(200);
    expect(await dish()).toMatchObject({ dailyLimit: 10, soldToday: 5, limitReached: false });
    expect((await book(5)).status).toBe(201);
    expect((await book(1)).status).toBe(400);
    await both.call(`/menu/${soup}/daily-limit`, both.owner, "PUT", { dailyLimit: null, siteId });
    expect((await book(1)).status).toBe(201);
  });

  it("refuses a count or limit that is not a whole number", async () => {
    expect((await both.call(`/menu/${soup}/daily-limit`, both.owner, "PUT", { sold: -1, siteId })).status).toBe(400);
    expect((await both.call(`/menu/${soup}/daily-limit`, both.owner, "PUT", { dailyLimit: 0 })).status).toBe(400);
    expect((await both.call(`/menu/nope/daily-limit`, both.owner, "PUT", { dailyLimit: 2 })).status).toBe(404);
  });
});
