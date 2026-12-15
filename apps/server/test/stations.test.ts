import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * Kitchen stations (ADR 0029, amendment "stations"): the stations of a site, the station that makes each dish there, the shortcut per
 * category, and which orders a kitchen display or a helping prep display then shows. A dish without a station shows everywhere.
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
async function paired(mode: string, config: object = {}, siteId = ids.site!): Promise<{ cookie: string; id: string }> {
  const p = await json<{ code: string; secret: string }>(await screen("/pair", "", "POST"));
  const made = await both.call("/screens", both.owner, "POST", { code: p.code, siteId, name: "Screen", mode, config });
  expect(made.status).toBe(201);
  const res = await screen("/pair/poll", "", "POST", { secret: p.secret });
  return { cookie: cookies(res.headers), id: (await json<{ id: string }>(made)).id };
}
const names = async (cookie: string) => {
  const answer = await json<{ orders: { name: string }[]; stations: string[] }>(await screen("/orders", cookie));
  return { dishes: answer.orders.map((o) => o.name).sort(), stations: answer.stations };
};
const station = async (name: string, siteId = ids.site) => {
  const r = await both.call("/stations", both.owner, "POST", { siteId, name });
  expect(r.status, await r.clone().text()).toBe(201);
  return (await json<{ id: string }>(r)).id;
};
const listed = async (siteId = ids.site) =>
  json<{
    stations: { id: string; name: string; dishes: number }[];
    dishes: { id: string; name: string; category: string | null; stationId: string | null }[];
  }>(await both.call(`/stations?siteId=${siteId}`, both.owner));

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  expect((await call("/apps", owner, "PUT", { shifts: true, tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  ids.other = (await json<{ id: string }>(await call("/sites", owner, "POST", { name: "Second" }))).id;
  const water = (await json<{ id: string }>(await call("/ingredients", owner, "POST", { name: "Water" }))).id;
  const dish = async (name: string, category: string | null) => {
    const r = await call("/menu", owner, "POST", {
      name,
      category,
      prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
      components: [{ ingredientId: water, qty: 100, unit: "ml" }],
    });
    expect(r.status, await r.clone().text()).toBe(201);
    const id = (await json<{ id: string }>(r)).id;
    const sold = await call("/stock/used", owner, "POST", {
      kind: "sold",
      menuItemId: id,
      qty: 1,
      eventId: crypto.randomUUID(),
      siteId: ids.site,
    });
    expect(sold.status, await sold.clone().text()).toBeLessThan(300);
    return id;
  };
  ids.penne = await dish("Penne", "Pasta");
  ids.ravioli = await dish("Ravioli", "Pasta");
  ids.tiramisu = await dish("Tiramisu", "Desserts");
  ids.bread = await dish("Bread", null);
}, 60_000);
afterAll(async () => both.db.close());

describe("kitchen stations", () => {
  it("are kept per site, by name, by who may change screens", async () => {
    ids.pasta = await station("Pasta station");
    ids.dessert = await station("  Dessert   station ");
    ids.far = await station("Pasta station", ids.other);
    expect((await both.call("/stations", both.owner, "POST", { siteId: ids.site, name: "pasta STATION" })).status).toBe(400);
    expect((await both.call("/stations", both.owner, "POST", { siteId: ids.site, name: "" })).status).toBe(400);
    expect((await both.call("/stations", both.owner, "POST", { siteId: "nope", name: "Grill" })).status).toBe(400);
    expect((await both.call("/stations", both.cook, "POST", { siteId: ids.site, name: "Grill" })).status).toBe(403);
    expect((await both.call(`/stations?siteId=${ids.site}`, both.cook)).status).toBe(403);
    expect((await both.call(`/stations/${ids.dessert}`, both.owner, "PATCH", { name: "Desserts" })).status).toBe(200);
    expect((await both.call(`/stations/${ids.dessert}`, both.owner, "PATCH", { name: "Pasta station" })).status).toBe(400);
    expect((await both.call("/stations/nope", both.owner, "PATCH", { name: "X" })).status).toBe(404);
    expect((await listed()).stations).toEqual([
      { id: ids.pasta, siteId: ids.site, name: "Pasta station", dishes: 0 },
      { id: ids.dessert, siteId: ids.site, name: "Desserts", dishes: 0 },
    ]);
    expect((await listed(ids.other)).stations.map((s) => s.id)).toEqual([ids.far]);
  });

  it("give a dish its station at one site, one dish at a time or a whole category, with no price in the answer", async () => {
    expect(
      (await both.call("/stations/dish", both.owner, "PUT", { siteId: ids.site, menuItemId: ids.tiramisu, stationId: ids.dessert })).status,
    ).toBe(200);
    // A station of another site is not a station here.
    expect(
      (await both.call("/stations/dish", both.owner, "PUT", { siteId: ids.site, menuItemId: ids.penne, stationId: ids.far })).status,
    ).toBe(400);
    expect(
      (await both.call("/stations/dish", both.owner, "PUT", { siteId: ids.site, menuItemId: "nope", stationId: ids.pasta })).status,
    ).toBe(400);
    expect(
      (await both.call("/stations/dish", both.cook, "PUT", { siteId: ids.site, menuItemId: ids.penne, stationId: ids.pasta })).status,
    ).toBe(403);
    const shortcut = await both.call("/stations/category", both.owner, "PUT", {
      siteId: ids.site,
      category: "Pasta",
      stationId: ids.pasta,
    });
    expect(await json(shortcut)).toEqual({ changed: 2 });
    // Asked again, nothing is left to change.
    expect(
      await json(await both.call("/stations/category", both.owner, "PUT", { siteId: ids.site, category: "Pasta", stationId: ids.pasta })),
    ).toEqual({
      changed: 0,
    });
    expect(
      (await both.call("/stations/category", both.owner, "PUT", { siteId: ids.site, category: "Soups", stationId: ids.pasta })).status,
    ).toBe(400);
    const now = await listed();
    expect(now.dishes).toEqual([
      { id: ids.bread, name: "Bread", category: null, stationId: null, course: null, plateMinutes: null, addons: [] },
      { id: ids.penne, name: "Penne", category: "Pasta", stationId: ids.pasta, course: null, plateMinutes: null, addons: [] },
      { id: ids.ravioli, name: "Ravioli", category: "Pasta", stationId: ids.pasta, course: null, plateMinutes: null, addons: [] },
      { id: ids.tiramisu, name: "Tiramisu", category: "Desserts", stationId: ids.dessert, course: null, plateMinutes: null, addons: [] },
    ]);
    expect(now.stations.map((s) => s.dishes)).toEqual([2, 1]);
    expect(JSON.stringify(now)).not.toMatch(/price|cost|cents/i);
    // The other site has the same dishes and none of these stations.
    expect((await listed(ids.other)).dishes.every((d) => d.stationId === null)).toBe(true);
  });

  it("send an order to the display of its station, and a dish without a station to every display", async () => {
    const pass = await paired("kitchen", { shows: "orders" });
    expect(await names(pass.cookie)).toEqual({ dishes: ["Bread", "Penne", "Ravioli", "Tiramisu"], stations: [] });
    const pasta = await paired("kitchen", { shows: "orders", stations: [ids.pasta, "gone", ids.pasta] });
    expect(await names(pasta.cookie)).toEqual({ dishes: ["Bread", "Penne", "Ravioli"], stations: ["Pasta station"] });
    const sweet = await paired("kitchen", { shows: "orders", stations: [ids.dessert] });
    expect(await names(sweet.cookie)).toEqual({ dishes: ["Bread", "Tiramisu"], stations: ["Desserts"] });
    // A screen whose only station is gone shows everything, never nothing.
    const lost = await paired("kitchen", { shows: "orders", stations: ["gone"] });
    expect((await names(lost.cookie)).dishes).toHaveLength(4);
  });

  it("let a prep display help one station, or all of them", async () => {
    const prep = await paired("prep");
    expect((await json(await screen("/prep/stations", prep.cookie))).stations).toEqual([
      { id: ids.pasta, name: "Pasta station" },
      { id: ids.dessert, name: "Desserts" },
    ]);
    expect((await screen("/prep/orders", prep.cookie, "POST", { on: true, stationId: ids.far })).status).toBe(400);
    expect((await json(await screen("/prep/orders", prep.cookie, "POST", { on: true, stationId: ids.dessert }))).ordersStation).toBe(
      ids.dessert,
    );
    expect(await names(prep.cookie)).toEqual({ dishes: ["Bread", "Tiramisu"], stations: ["Desserts"] });
    // Stopping forgets the station; starting from the back office without one helps every station.
    await screen("/prep/orders", prep.cookie, "POST", { on: false });
    const all = await json(await both.call(`/screens/${prep.id}/orders`, both.owner, "POST", { on: true }));
    expect(all.ordersStation).toBeNull();
    expect((await names(prep.cookie)).dishes).toHaveLength(4);
    expect((await both.call(`/screens/${prep.id}/orders`, both.owner, "POST", { on: true, stationId: "nope" })).status).toBe(400);
    const one = await json(await both.call(`/screens/${prep.id}/orders`, both.owner, "POST", { on: true, stationId: ids.pasta }));
    expect(one.ordersStation).toBe(ids.pasta);
    expect((await names(prep.cookie)).dishes).toEqual(["Bread", "Penne", "Ravioli"]);
    expect((await screen("/prep/stations", (await paired("kitchen")).cookie)).status).toBe(403);
  });

  it("take a station away: its dishes then show on every display", async () => {
    expect((await both.call(`/stations/${ids.dessert}`, both.cook, "DELETE")).status).toBe(403);
    expect((await both.call(`/stations/${ids.dessert}`, both.owner, "DELETE")).status).toBe(200);
    expect((await both.call(`/stations/${ids.dessert}`, both.owner, "DELETE")).status).toBe(404);
    const now = await listed();
    expect(now.stations.map((s) => s.name)).toEqual(["Pasta station"]);
    expect(now.dishes.find((d) => d.id === ids.tiramisu)!.stationId).toBeNull();
    const pasta = await paired("kitchen", { shows: "orders", stations: [ids.pasta] });
    expect((await names(pasta.cookie)).dishes).toEqual(["Bread", "Penne", "Ravioli", "Tiramisu"]);
    // The name is free again for a new station.
    await station("Desserts");
  });
});
