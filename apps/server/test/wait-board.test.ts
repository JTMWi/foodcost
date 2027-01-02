import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * The wait time screen (mode `board`): what a screen paired for it is told, what it is never told, and the routes that put an order on it
 * and hand it over.
 */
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
async function paired(mode: string, config: object = {}): Promise<string> {
  const p = await json<{ code: string; secret: string }>(await screen("/pair", "", "POST"));
  const made = await both.call("/screens", both.owner, "POST", { code: p.code, siteId: ids.site, name: mode, mode, config });
  expect(made.status).toBe(201);
  return cookies((await screen("/pair/poll", "", "POST", { secret: p.secret })).headers);
}
const book = (label: string, extra: object = {}) =>
  both.call("/orders", both.owner, "POST", { siteId: ids.site, label, lines: [{ menuItemId: ids.penne }], ...extra });
const wall = async () =>
  (await json<{ orders: { id: string; number: number | null; name: string | null; state: string }[] }>(await screen("/board", ids.board!)))
    .orders;

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const water = (await json<{ id: string }>(await call("/ingredients", owner, "POST", { name: "Water" }))).id;
  const made = await call("/menu", owner, "POST", {
    name: "Penne",
    category: "Pasta",
    prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
    components: [{ ingredientId: water, qty: 100, unit: "ml" }],
  });
  ids.penne = (await json<{ id: string }>(made)).id;
  ids.board = await paired("board", { readyMinutes: 999, showNames: true, sound: false, extra: "left out" });
  ids.kitchen = await paired("kitchen");
}, 60_000);
afterAll(async () => both.db.close());

describe("the wait time screen", () => {
  it("keeps only the options it knows, and a screen of another mode may not read it", async () => {
    const config = await json(await screen("/config", ids.board!));
    expect(config.mode).toBe("board");
    expect(config.config).toMatchObject({ readyMinutes: 120, showReceived: true, showNames: true, sound: false });
    expect(config.config.extra).toBeUndefined();
    expect((await screen("/board", ids.kitchen!)).status).toBe(403);
  });

  it("follows the business's template for customer screens: its columns are sent with the settings, and a wrong one is refused", async () => {
    // Without a template the screen is told none; the other modes never get one.
    expect((await json(await screen("/config", ids.board!))).template).toBeNull();
    expect((await json(await screen("/config", ids.kitchen!))).template).toBeNull();
    expect((await both.call("/apps", both.owner, "PUT", { templates: true })).status).toBe(200);
    const cell = (col: number, span: number, row: number, rows: number) => ({ col, span, row, rows });
    const columns = {
      desk: { received: cell(1, 3, 1, 6), preparing: cell(4, 4, 1, 6), ready: cell(8, 5, 1, 6) },
      tablet: { received: cell(1, 2, 1, 6), preparing: cell(3, 3, 1, 6), ready: cell(6, 3, 1, 6) },
      phone: { received: cell(1, 1, 1, 2), preparing: cell(1, 1, 3, 2), ready: cell(1, 1, 5, 2) },
    };
    const template = { kind: "customer", sidebar: "open", menus: "locked", pages: { board: { columns } } };
    const put = (t: unknown) => both.call("/template", both.owner, "PUT", t);
    expect((await put(template)).status).toBe(200);
    const sent = (await json(await screen("/config", ids.board!))).template;
    expect(sent.pages.board.columns.desk.ready).toEqual(cell(8, 5, 1, 6));
    // Overlapping columns, a column too small, and blocks on a page that has none are all refused with the page named.
    const overlapping = { ...columns, desk: { ...columns.desk, ready: cell(3, 5, 1, 6) } };
    const narrow = { ...columns, desk: { ...columns.desk, received: cell(1, 1, 1, 6), preparing: cell(2, 4, 1, 6) } };
    for (const bad of [{ columns: overlapping }, { columns: narrow }, { columns, body: ["content"] }]) {
      const r = await put({ ...template, pages: { board: bad } });
      expect(r.status).toBe(400);
      expect((await json(r)).field).toBe("pages.board");
    }
    expect((await both.call("/template?kind=customer", both.owner, "DELETE")).status).toBe(200);
  });

  it("lists takeout orders by number and first name, in their column, and nothing else about them", async () => {
    expect((await wall()).length).toBe(0);
    const r = await book("Anna Peeters", { kind: "takeout", boardName: "Anna Peeters", note: "no onions" });
    expect(r.status).toBe(201);
    ids.anna = (await json(r)).id;
    const dine = await book("Table 7", { kind: "dine_in" });
    expect(dine.status).toBe(201);
    const list = await wall();
    expect(list.map((o) => [o.number, o.name, o.state])).toEqual([[1, "Anna", "received"]]);
    const raw = JSON.stringify(await (await screen("/board", ids.board!)).json());
    expect(raw).not.toMatch(/Peeters|Table|Penne|onions|price|cents/i);
  });

  it("follows the kitchen: accepted is being prepared, done is ready", async () => {
    expect((await screen(`/tickets/${ids.anna!}/accept`, ids.kitchen!, "POST")).status).toBe(200);
    expect((await wall())[0]!.state).toBe("preparing");
    expect((await screen(`/tickets/${ids.anna!}/done`, ids.kitchen!, "POST", {})).status).toBe(200);
    expect((await wall())[0]!.state).toBe("ready");
  });

  it("is given an order by hand, with a name, and the order leaves when it is handed over", async () => {
    const r = await book("Table 7b", { kind: "dine_in" });
    const id = (await json(r)).id;
    const put = await both.call(`/orders/${id}/board?siteId=${ids.site}`, both.owner, "PUT", { board: true, name: "Bram de Vries" });
    expect(put.status).toBe(200);
    expect(await json(put)).toMatchObject({ board: true, number: 2, name: "Bram" });
    expect((await wall()).map((o) => o.name)).toContain("Bram");
    expect((await both.call(`/orders/${id}/board?siteId=${ids.site}`, both.owner, "PUT", { board: "maybe" })).status).toBe(400);
    expect((await both.call(`/orders/${ids.anna!}/handed-over?siteId=${ids.site}`, both.owner, "POST")).status).toBe(200);
    expect((await wall()).map((o) => o.name)).not.toContain("Anna");
  });

  it("shows a ready order on the kitchen display as ready for pickup, and hands it over from there", async () => {
    const id = (await json(await book("Takeaway pickup", { kind: "takeout" }))).id as string;
    const pickup = async () =>
      (await json<{ pickup: Record<string, unknown>[] }>(await screen("/tickets", ids.kitchen!))).pickup.filter((o) => o.id === id);
    expect(await pickup()).toEqual([]);
    expect((await screen(`/tickets/${id}/accept`, ids.kitchen!, "POST")).status).toBe(200);
    expect((await screen(`/tickets/${id}/done`, ids.kitchen!, "POST", {})).status).toBe(200);
    const ready = await pickup();
    expect(ready).toHaveLength(1);
    expect(Object.keys(ready[0]!).sort()).toEqual(["id", "name", "number", "since"]);
    expect((await screen(`/tickets/${id}/handed-over`, ids.kitchen!, "POST")).status).toBe(200);
    expect(await pickup()).toEqual([]);
    expect((await wall()).map((o) => o.id)).not.toContain(id);
    expect((await screen(`/tickets/${id}/handed-over`, ids.board!, "POST")).status).toBe(403);
  });

  it("lists the orders on the screen for staff, with no dish and no price, until they are handed over", async () => {
    const id = (await json(await book("Takeaway staff list", { kind: "takeout" }))).id as string;
    const r = await both.call(`/orders/board?siteId=${ids.site}`, both.owner);
    expect(r.status).toBe(200);
    const orders = (await json<{ orders: Record<string, unknown>[] }>(r)).orders;
    expect(orders.map((o) => o.id)).toContain(id);
    for (const o of orders) expect(Object.keys(o).sort()).toEqual(["extraMinutes", "id", "name", "number", "since", "state"]);
    expect((await both.call(`/orders/${id}/handed-over?siteId=${ids.site}`, both.owner, "POST")).status).toBe(200);
    const after = (await json<{ orders: { id: string }[] }>(await both.call(`/orders/board?siteId=${ids.site}`, both.owner))).orders;
    expect(after.map((o) => o.id)).not.toContain(id);
  });

  it("can show numbers only", async () => {
    const numbers = await paired("board", { showNames: false });
    const list = (await json<{ orders: { name: string | null }[] }>(await screen("/board", numbers))).orders;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((o) => o.name === null)).toBe(true);
  });
});
