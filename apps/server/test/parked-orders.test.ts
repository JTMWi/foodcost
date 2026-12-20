import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * Parked orders (ADR 0029, amendment "parked orders"): an order booked for later waits out of the way of the displays until a little
 * before its time (the time wanted minus the longest minutes to plate), unless a server or a cook lets it go early.
 */
let both: Install;
const ids: Record<string, string> = {};
const HOUR = 3_600_000;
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
const lists = async (cookie: string) => {
  const a = await json<{ orders: { id: string }[]; upcoming: { id: string; parked: boolean; readyAt: number }[] }>(
    await screen("/tickets", cookie),
  );
  return { open: a.orders.map((o) => o.id), upcoming: a.upcoming.map((o) => o.id) };
};
const book = (label: string, readyAt?: number) =>
  both.call("/orders", both.owner, "POST", {
    siteId: ids.site,
    label,
    lines: [{ menuItemId: ids.penne }],
    ...(readyAt ? { readyAt } : {}),
  });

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
  expect((await call("/stations/dish", owner, "PUT", { siteId: ids.site, menuItemId: ids.penne, plateMinutes: 30 })).status).toBe(200);
  ids.tv = await paired();
}, 60_000);
afterAll(async () => both.db.close());

describe("a parked order", () => {
  it("is refused when its time has passed or is more than a year away, and a plain order is not parked", async () => {
    expect((await book("Past", Date.now() - HOUR)).status).toBe(400);
    expect((await book("Far", Date.now() + 400 * 24 * HOUR)).status).toBe(400);
    const now = await json(await book("Now"));
    expect((await lists(ids.tv!)).open).toContain(now.id);
  });

  it("can be booked for any day: the phone lists it, a display shows only the next day", async () => {
    const week = await json(await book("Next week", Date.now() + 7 * 24 * HOUR));
    const l = await lists(ids.tv!);
    expect(l.upcoming).not.toContain(week.id);
    expect(l.open).not.toContain(week.id);
    const parked = await json(await both.call(`/orders/parked?siteId=${ids.site}`, both.owner));
    expect(parked.orders.map((o: { id: string }) => o.id)).toContain(week.id);
    expect((await both.call(`/orders/${week.id}?siteId=${ids.site}`, both.owner, "DELETE")).status).toBe(200);
  });

  it("waits for its time: upcoming on a display, not new, and it can't be accepted or done", async () => {
    const r = await book("Table 5", Date.now() + 2 * HOUR);
    expect(r.status).toBe(201);
    ids.late = (await json(r)).id;
    const l = await lists(ids.tv!);
    expect(l.open).not.toContain(ids.late!);
    expect(l.upcoming).toEqual([ids.late!]);
    expect((await screen(`/tickets/${ids.late!}/accept`, ids.tv!, "POST")).status).toBe(400);
    expect((await screen(`/tickets/${ids.late!}/done`, ids.tv!, "POST", {})).status).toBe(400);
    const parked = await json(await both.call(`/orders/parked?siteId=${ids.site}`, both.owner));
    expect(parked.orders.map((o: { id: string }) => o.id)).toEqual([ids.late!]);
    expect(
      (await json(await both.call(`/orders/open?siteId=${ids.site}`, both.owner))).orders.map((o: { id: string }) => o.id),
    ).not.toContain(ids.late!);
  });

  it("turns into a normal order by itself the longest minutes to plate before its time", async () => {
    // Wanted in 20 minutes, the dish takes 30: it is already time to start.
    const soon = await json(await book("Soon", Date.now() + 20 * 60_000));
    const l = await lists(ids.tv!);
    expect(l.open).toContain(soon.id);
    expect(l.upcoming).not.toContain(soon.id);
  });

  it("is let go early by a cook from a display, and the person who booked it is told once", async () => {
    expect((await screen(`/tickets/${ids.late!}/release`, ids.tv!, "POST")).status).toBe(200);
    expect((await screen(`/tickets/${ids.late!}/release`, ids.tv!, "POST")).status).toBe(200);
    const l = await lists(ids.tv!);
    expect(l.open).toContain(ids.late!);
    expect(l.upcoming).toEqual([]);
    const notices = (await json(await both.call(`/orders/notices?siteId=${ids.site}`, both.owner))).notices.filter(
      (n: { kind: string }) => n.kind === "released",
    );
    expect(notices.map((n: { label: string; dish: string }) => [n.label, n.dish])).toEqual([["Table 5", "Penne"]]);
    expect((await screen(`/tickets/${ids.late!}/accept`, ids.tv!, "POST")).status).toBe(200);
  });

  it("can be sent now by the server who booked it (no notice for themselves), wait again until accepted, move and be taken off", async () => {
    const id = (await json(await book("Table 6", Date.now() + 3 * HOUR))).id as string;
    const r = await both.call(`/orders/${id}/release?siteId=${ids.site}`, both.owner, "POST");
    expect(r.status).toBe(200);
    expect((await lists(ids.tv!)).open).toContain(id);
    const back = await both.call(`/orders/${id}/park-again?siteId=${ids.site}`, both.owner, "POST");
    expect(back.status).toBe(200);
    expect((await lists(ids.tv!)).upcoming).toContain(id);
    expect(
      (await both.call(`/orders/${id}/ready-at?siteId=${ids.site}`, both.owner, "PUT", { readyAt: Date.now() + 4 * HOUR })).status,
    ).toBe(200);
    expect((await both.call(`/orders/${id}/ready-at?siteId=${ids.site}`, both.owner, "PUT", { readyAt: "soon" })).status).toBe(400);
    expect((await both.call(`/orders/${id}?siteId=${ids.site}`, both.owner, "DELETE")).status).toBe(200);
    const l = await lists(ids.tv!);
    expect([...l.open, ...l.upcoming]).not.toContain(id);
    // Nothing from the server's own release reached them as a notice.
    const mine = (await json(await both.call(`/orders/notices?siteId=${ids.site}`, both.owner))).notices.filter(
      (n: { label: string; kind: string }) => n.label === "Table 6" && n.kind === "released",
    );
    expect(mine).toEqual([]);
  });

  it("can't wait again once the kitchen accepted a dish", async () => {
    // ids.late! was released and accepted above.
    expect((await both.call(`/orders/${ids.late!}/park-again?siteId=${ids.site}`, both.owner, "POST")).status).toBe(400);
    expect((await both.call(`/orders/${ids.late!}?siteId=${ids.site}`, both.owner, "DELETE")).status).toBe(400);
  });
});
