import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_NAMES, APP_NEEDS, appDefaults, withNeeds } from "@foodcost/auth";
import { appOfPath, appsOfPath } from "../src/app-routes.ts";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/*
 * Optional parts (John, 2026-12-16): a business uses only the parts it needs. Stock, the store screens and the till each
 * have a switch that closes their routes for everyone, whatever asks; what is off deletes nothing, and the parts that
 * stay on keep working.
 */
let both: Install;
let siteId = "";
const json = async <T>(r: Response) => (await r.json()) as T;
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const screenCall = (path: string, ck: string, method = "GET", body?: unknown) =>
  both.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie: ck, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const hub = (path: string, token: string, method = "GET") =>
  both.app.request(`${BASE}/api/till/v1${path}`, { method, headers: { authorization: `Bearer ${token}` } });
const off = async (r: Response) => ({ status: r.status, appOff: (await json<{ appOff?: string }>(r)).appOff });

beforeAll(async () => {
  both = await install();
  siteId = (await json<{ id: string }[]>(await both.call("/sites", both.owner)))[0]!.id;
}, 60_000);
afterAll(async () => {
  await both.db.close();
  cleanUp();
});

describe("what each part stands on", () => {
  it("names a need for every part, and a part whose need is off is off", () => {
    expect(Object.keys(APP_NEEDS).sort()).toEqual([...APP_NAMES].sort());
    const all = appDefaults("kitchen");
    expect(withNeeds({ ...all, kitchen: false })).toMatchObject({
      kitchen: false,
      stock: false,
      inventory: false,
      till: false,
      screens: true,
    });
    // The inventory app is a way to count stock: off with stock, though food costing is on.
    expect(withNeeds({ ...all, stock: false })).toMatchObject({ kitchen: true, stock: false, inventory: false, till: true });
    expect(withNeeds({ ...all, shifts: false, tasks: true })).toMatchObject({ tasks: false });
    // A business that never chose keeps everything it had before the switches existed.
    expect(all).toMatchObject({ stock: true, screens: true, till: true });
    expect(appDefaults("shifts")).toMatchObject({ kitchen: false, stock: false, till: false, screens: true });
  });

  it("gives every path its part", () => {
    for (const p of ["/screens", "/screens/1/slides", "/api/kitchen/screens/1/pair"]) expect(appOfPath(p), p).toBe("screens");
    // A menu on a screen is made of dishes: it needs both.
    for (const p of ["/menus", "/menus/1/picture", "/menu-schedules", "/menu-logo"])
      expect(appsOfPath(p), p).toEqual(["kitchen", "screens"]);
    // The dish list itself is food costing, as are the orders the kitchen gets.
    for (const p of ["/menu", "/menu/1/sold-out", "/menu-settings", "/orders/open", "/stations"])
      expect(appsOfPath(p), p).toEqual(["kitchen"]);
    expect(appsOfPath("/apps")).toEqual([]);
    // The template editor (ADR 0050, fifth step): the library is the part; the live template every page reads is shared.
    expect(appsOfPath("/templates")).toEqual(["templates"]);
    expect(appsOfPath("/template")).toEqual([]);
  });
});

describe("stock switched off", () => {
  it("closes the stock routes for everyone and leaves recipes, prices and the kitchen's orders open", async () => {
    const { call, owner, manager, cook } = both;
    expect((await call("/stock", cook)).status).toBe(200);
    expect((await call("/apps", cook, "PUT", { stock: false })).status).toBe(403);
    expect(await json(await call("/apps", owner, "PUT", { stock: false }))).toMatchObject({
      kitchen: true,
      stock: false,
      inventory: false,
    });
    for (const who of [owner, manager, cook])
      for (const path of ["/stock", "/stocktakes", "/stock/orders", "/stock/production", "/stock/reports/value"])
        expect(await off(await call(path, who)), path).toEqual({ status: 403, appOff: "stock" });
    expect(await off(await call("/stock/counts", cook, "POST", { counts: [] }))).toEqual({ status: 403, appOff: "stock" });
    for (const path of ["/recipes", "/ingredients", "/menu", "/orders/open"]) expect((await call(path, owner)).status, path).toBe(200);
    // The inventory app's own switch is kept as chosen: back on with stock.
    expect(await json(await call("/apps", owner, "PUT", { stock: true }))).toMatchObject({ stock: true, inventory: true });
    expect((await call("/stock", cook)).status).toBe(200);
  });

  it("says food costing when that is the switch that is off", async () => {
    const { call, owner } = both;
    await call("/apps", owner, "PUT", { shifts: true, kitchen: false });
    expect(await off(await call("/stock", owner))).toEqual({ status: 403, appOff: "kitchen" });
    expect(await off(await call("/tills", owner))).toEqual({ status: 403, appOff: "kitchen" });
    expect(await off(await call("/menus", owner))).toEqual({ status: 403, appOff: "kitchen" });
    // Screens stand on nothing: a clock kiosk or a picture screen works where only shifts are planned.
    expect((await call("/screens", owner)).status).toBe(200);
    await call("/apps", owner, "PUT", { kitchen: true, shifts: false });
  });
});

describe("store screens switched off", () => {
  it("closes the back office routes and the screen's own, and the screen stays paired", async () => {
    const { call, owner, manager } = both;
    const p = await json<{ code: string; secret: string }>(await screenCall("/pair", "", "POST"));
    const made = await call("/screens", owner, "POST", { code: p.code, siteId, name: "Window", mode: "pictures", config: {} });
    expect(made.status, await made.clone().text()).toBe(201);
    const cookie = cookies((await screenCall("/pair/poll", "", "POST", { secret: p.secret })).headers);
    expect((await screenCall("/config", cookie)).status).toBe(200);

    expect(await json(await call("/apps", owner, "PUT", { screens: false }))).toMatchObject({ screens: false, kitchen: true });
    for (const who of [owner, manager])
      for (const path of ["/screens", "/menus", "/menu-schedules"])
        expect(await off(await call(path, who)), path).toEqual({ status: 403, appOff: "screens" });
    // Not a 401: the screen must not think it was unpaired (a clock kiosk would wipe what it keeps).
    for (const path of ["/config", "/slides"])
      expect(await off(await screenCall(path, cookie)), path).toEqual({ status: 403, appOff: "screens" });
    expect((await screenCall("/config", "")).status).toBe(401);
    // What does not need a screen goes on.
    for (const path of ["/menu", "/recipes", "/stock"]) expect((await call(path, owner)).status, path).toBe(200);

    await call("/apps", owner, "PUT", { screens: true });
    expect((await screenCall("/config", cookie)).status).toBe(200);
    expect((await json<{ screens: { name: string }[] }>(await call("/screens", owner))).screens.map((s) => s.name)).toEqual(["Window"]);
  });
});

describe("the till switched off", () => {
  it("closes the Till page's routes and the hub's, and the hub stays enrolled", async () => {
    const { call, owner } = both;
    const start = await json<{ code: string; secret: string }>(await both.app.request(`${BASE}/api/till/v1/pair`, { method: "POST" }));
    const claimed = await call("/tills", owner, "POST", { code: start.code, siteId, name: "Counter" });
    expect(claimed.status, await claimed.clone().text()).toBe(201);
    const polled = await both.app.request(`${BASE}/api/till/v1/pair/poll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: start.secret }),
    });
    const { token } = await json<{ token: string }>(polled);
    expect((await hub("/site", token)).status).toBe(200);

    expect(await json(await call("/apps", owner, "PUT", { till: false }))).toMatchObject({ till: false, kitchen: true, stock: true });
    for (const path of ["/tills", "/tills/products", "/menu-versions"])
      expect(await off(await call(path, owner)), path).toEqual({ status: 403, appOff: "till" });
    for (const path of ["/site", "/menu/latest", "/kitchen"])
      expect(await off(await hub(path, token)), path).toEqual({ status: 403, appOff: "till" });
    for (const path of ["/menu", "/stock", "/orders/open"]) expect((await call(path, owner)).status, path).toBe(200);

    await call("/apps", owner, "PUT", { till: true });
    expect((await hub("/site", token)).status).toBe(200);
  });
});

/*
 * Parts work together by themselves (John's rule): a link between two parts shows when both are on, and leaves no gap and
 * no error when one is off.
 */
describe("parts that work together", () => {
  it("stock and Home: what runs low and what is on order show only while stock is on", async () => {
    const { call, owner } = both;
    type Home = { kitchen: { low: unknown; orders: unknown; orderBy: unknown } | null };
    const withStock = await json<Home>(await call("/home", owner));
    expect(withStock.kitchen?.low).toEqual({ count: 0, names: [] });
    expect(withStock.kitchen?.orders).toEqual({ waiting: 0, drafts: 0 });
    await call("/apps", owner, "PUT", { stock: false });
    const without = await json<Home>(await call("/home", owner));
    // Still an answer (what was sold, the suppliers' prices), with nothing about stock in it.
    expect(without.kitchen).toMatchObject({ low: null, orders: null, orderBy: null });
    await call("/apps", owner, "PUT", { stock: true });
  });

  it("stock and invoices: an invoice still sets prices with stock off, and puts nothing into stock", async () => {
    const { call, owner } = both;
    const apply = (toStock: boolean) => call("/invoices/apply", owner, "POST", { id: "none", lines: [], toStock });
    await call("/apps", owner, "PUT", { stock: false });
    expect(await off(await apply(true))).toEqual({ status: 403, appOff: "stock" });
    // Without "into stock" the route is open: this invoice does not exist, which is another answer than "switched off".
    const plain = await apply(false);
    expect(plain.status).not.toBe(403);
    await call("/apps", owner, "PUT", { stock: true });
  });

  it("stock and notifications: 'an order is due' is offered only while stock is on", async () => {
    const { call, owner } = both;
    const kinds = async () => (await json<{ offered: { push: string[] } }>(await call("/push/choices", owner))).offered.push;
    expect(await kinds()).toContain("orderdue");
    await call("/apps", owner, "PUT", { stock: false });
    expect(await kinds()).not.toContain("orderdue");
    await call("/apps", owner, "PUT", { stock: true });
  });

  it("orders and a kitchen display without stock: an order is booked, finished on the display and listed as sold", async () => {
    const { call, owner, cook } = both;
    const made = await call("/menu", owner, "POST", {
      name: "Soup",
      prices: [{ channel: "dine_in", priceCents: 700, vatPercent: 12 }],
      components: [],
    });
    expect(made.status, await made.clone().text()).toBe(201);
    const soup = (await json<{ id: string }>(made)).id;
    const p = await json<{ code: string; secret: string }>(await screenCall("/pair", "", "POST"));
    await call("/screens", owner, "POST", { code: p.code, siteId, name: "Pass", mode: "kitchen", config: {} });
    const tv = cookies((await screenCall("/pair/poll", "", "POST", { secret: p.secret })).headers);

    // The till part's tests paired a till at this site; these orders are about the parts, so the site signs nowhere.
    await both.db.kysely.updateTable("sites").set({ fiscal_mode: "none" }).where("id", "=", siteId).execute();
    await call("/apps", owner, "PUT", { stock: false });
    const booked = await call("/orders", cook, "POST", { siteId, label: "Table 1", lines: [{ menuItemId: soup, qty: 2 }] });
    expect(booked.status, await booked.clone().text()).toBe(201);
    const order = (await json<{ id: string }>(booked)).id;
    const open = await json<{ orders: { id: string }[] }>(await screenCall("/tickets", tv));
    expect(open.orders.map((o) => o.id)).toEqual([order]);
    expect((await screenCall(`/tickets/${order}/accept`, tv, "POST")).status).toBe(200);
    expect((await screenCall(`/tickets/${order}/done`, tv, "POST", {})).status).toBe(200);
    const sold = await json<{ name: string; qty: number }[]>(await call(`/orders/history?siteId=${siteId}`, owner));
    expect(sold.map((e) => `${e.qty} ${e.name}`)).toEqual(["2 Soup"]);
    // The stock screens stay closed all the while, and the sale is there when stock is switched on again.
    expect(await off(await call("/stock", owner))).toEqual({ status: 403, appOff: "stock" });
    await call("/apps", owner, "PUT", { stock: true });
    expect((await call("/stock", owner)).status).toBe(200);
    expect(await json<unknown[]>(await call(`/orders/history?siteId=${siteId}`, owner))).toHaveLength(1);
  });
});

describe("accounting and food costing together (ADR 0035, phase 2)", () => {
  it("offers a bill from an imported invoice only while both are on, and the rest of the books without food costing", async () => {
    const { call, owner } = both;
    await call("/apps", owner, "PUT", { accounting: true, kitchen: true });
    // Both on: the route is open (this invoice does not exist, so it answers 400, not 403).
    expect((await call("/books/from-invoice/none", owner)).status).toBe(400);
    await call("/apps", owner, "PUT", { kitchen: false, shifts: true });
    expect(await off(await call("/books/from-invoice/none", owner))).toEqual({ status: 403, appOff: "kitchen" });
    expect((await call("/books", owner)).status).toBe(200);
    await call("/apps", owner, "PUT", { kitchen: true });
    await call("/apps", owner, "PUT", { accounting: false });
    expect(await off(await call("/books/from-invoice/none", owner))).toEqual({ status: 403, appOff: "accounting" });
    expect(await off(await call("/books", owner))).toEqual({ status: 403, appOff: "accounting" });
  });
});

describe("accounting and the till together (ADR 0035, phase 3)", () => {
  it("offers the till's day figures for the takings only while both are on, and typed takings without the till", async () => {
    const { call, owner } = both;
    await call("/apps", owner, "PUT", { accounting: true, kitchen: true, till: true });
    expect((await call("/books/takings/from-till?date=2026-12-01", owner)).status).toBe(200);
    await call("/apps", owner, "PUT", { till: false });
    expect(await off(await call("/books/takings/from-till?date=2026-12-01", owner))).toEqual({ status: 403, appOff: "till" });
    await call("/apps", owner, "PUT", { till: true, kitchen: false, shifts: true });
    expect(await off(await call("/books/takings/from-till?date=2026-12-01", owner))).toEqual({ status: 403, appOff: "kitchen" });
    await call("/apps", owner, "PUT", { kitchen: true, accounting: false });
    expect(await off(await call("/books/takings/from-till?date=2026-12-01", owner))).toEqual({ status: 403, appOff: "accounting" });
  });

  it("sets the till against the takings (figures) only while both are on, and gives the books' own figures without the till", async () => {
    const { call, owner } = both;
    await call("/apps", owner, "PUT", { accounting: true, kitchen: true, till: true });
    await call("/books/setup", owner, "POST", { start: "2026-01-01" });
    const years = ((await (await call("/books", owner)).json()) as { years: { id: string }[] }).years;
    const id = years[0]!.id;
    expect((await call(`/books/figures/till?yearId=${id}`, owner)).status).toBe(200);
    await call("/apps", owner, "PUT", { till: false });
    expect(await off(await call(`/books/figures/till?yearId=${id}`, owner))).toEqual({ status: 403, appOff: "till" });
    expect((await call(`/books/figures?yearId=${id}`, owner)).status).toBe(200);
    await call("/apps", owner, "PUT", { accounting: false });
    expect(await off(await call(`/books/figures?yearId=${id}`, owner))).toEqual({ status: 403, appOff: "accounting" });
  });
});
