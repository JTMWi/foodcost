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
