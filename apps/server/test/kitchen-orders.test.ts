import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * Orders for the kitchen before a till (ADR 0029, amendment "orders, courses and the timer"): courses and minutes to plate per dish,
 * an order of several dishes booked by front of house, and what each station's display then sees, accepts and marks done. Done books
 * the dish as sold, once. No answer carries a price.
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
async function paired(config: object): Promise<string> {
  const p = await json<{ code: string; secret: string }>(await screen("/pair", "", "POST"));
  const made = await both.call("/screens", both.owner, "POST", { code: p.code, siteId: ids.site, name: "Screen", mode: "kitchen", config });
  expect(made.status).toBe(201);
  return cookies((await screen("/pair/poll", "", "POST", { secret: p.secret })).headers);
}
interface Line {
  id: string;
  name: string;
  qty: number;
  course: string | null;
  plateMinutes: number | null;
  acceptedAt: number | null;
  doneAt: number | null;
  own: boolean;
}
const tickets = async (cookie: string) =>
  (await json<{ orders: { id: string; label: string; lines: Line[] }[] }>(await screen("/tickets", cookie))).orders;
const brief = (lines: Line[]) =>
  lines.map((l) => `${l.qty} ${l.name} ${l.own ? "own" : "other"} ${l.doneAt ? "done" : l.acceptedAt ? "accepted" : "new"}`);

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  expect((await call("/apps", owner, "PUT", { shifts: true, tasks: true })).status).toBe(200);
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const water = (await json<{ id: string }>(await call("/ingredients", owner, "POST", { name: "Water" }))).id;
  ids.water = water;
  const dish = async (name: string, category: string) => {
    const r = await call("/menu", owner, "POST", {
      name,
      category,
      prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
      components: [{ ingredientId: water, qty: 100, unit: "ml" }],
    });
    expect(r.status, await r.clone().text()).toBe(201);
    return (await json<{ id: string }>(r)).id;
  };
  ids.penne = await dish("Penne", "Pasta");
  ids.steak = await dish("Steak", "Mains");
  ids.tiramisu = await dish("Tiramisu", "Desserts");
  const station = async (name: string) =>
    (await json<{ id: string }>(await call("/stations", owner, "POST", { siteId: ids.site, name }))).id;
  ids.pasta = await station("Pasta");
  ids.sweet = await station("Desserts");
  for (const [menuItemId, stationId] of [
    [ids.penne, ids.pasta],
    [ids.tiramisu, ids.sweet],
  ])
    expect((await call("/stations/dish", owner, "PUT", { siteId: ids.site, menuItemId, stationId })).status).toBe(200);
}, 60_000);
afterAll(async () => both.db.close());

describe("the usual stations", () => {
  it("are added once per name, checked like any station, and only by someone who sets up screens", async () => {
    const names = ["Pasta", "grill", "Bar"];
    const first = await both.call("/stations/defaults", both.owner, "POST", { siteId: ids.site, names });
    expect(first.status).toBe(201);
    // Pasta is already here (capitals do not matter).
    expect(await json(first)).toEqual({ added: 2 });
    expect(await json(await both.call("/stations/defaults", both.owner, "POST", { siteId: ids.site, names }))).toEqual({ added: 0 });
    const list = await json(await both.call(`/stations?siteId=${ids.site}`, both.owner));
    expect(list.stations.map((s: { name: string }) => s.name)).toEqual(expect.arrayContaining(["Pasta", "grill", "Bar"]));
    expect((await both.call("/stations/defaults", both.owner, "POST", { siteId: ids.site, names: [] })).status).toBe(400);
    expect((await both.call("/stations/defaults", both.owner, "POST", { siteId: ids.site, names: [""] })).status).toBe(400);
    expect((await both.call("/stations/defaults", both.cook, "POST", { siteId: ids.site, names })).status).toBe(403);
  });
});

describe("setting up a bar", () => {
  it("adds the drink menu groups with their targets and the bar's waste reasons once, and only for someone who may set them", async () => {
    const first = await json(await both.call("/stations/bar", both.owner, "POST", { siteId: ids.site }));
    // The Bar station was made by the test above.
    expect(first).toEqual({ stations: 0, menuGroups: 5, wasteReasons: 3 });
    expect(await json(await both.call("/stations/bar", both.owner, "POST", { siteId: ids.site }))).toEqual({
      stations: 0,
      menuGroups: 0,
      wasteReasons: 0,
    });
    const reasons = await json(await both.call("/stock/waste-reasons", both.owner));
    expect(reasons).toEqual(expect.arrayContaining(["Spilled", "Comped", "Wrong drink made", "Expired"]));
    const products = await json(await both.call("/tills/products", both.owner));
    expect(products.menuGroups.map((g: { name: string; targetPercent: number }) => [g.name, g.targetPercent])).toEqual(
      expect.arrayContaining([
        ["Spirits", 18],
        ["Wine", 32],
      ]),
    );
    expect((await both.call("/stations/bar", both.cook, "POST", { siteId: ids.site })).status).toBe(403);
    expect((await both.call("/stations/bar", both.owner, "POST", { siteId: 5 })).status).toBe(400);
  });
});

describe("courses and minutes to plate", () => {
  it("start with a ready-made list, and a dish gets a course and its minutes one at a time or per category", async () => {
    const start = await json(await both.call(`/stations?siteId=${ids.site}`, both.owner));
    expect(start.courses.map((c: { name: string }) => c.name)).toEqual([
      "Aperitif",
      "Starter",
      "Entrée",
      "Main course",
      "Second course",
      "Dessert",
    ]);
    const put = (body: object) => both.call("/stations/dish", both.owner, "PUT", { siteId: ids.site, ...body });
    expect((await put({ menuItemId: ids.penne, course: "main", plateMinutes: 12 })).status).toBe(200);
    expect((await put({ menuItemId: ids.steak, plateMinutes: 20 })).status).toBe(200);
    expect((await put({ menuItemId: ids.steak, course: "nope" })).status).toBe(400);
    expect((await put({ menuItemId: ids.steak, plateMinutes: 0 })).status).toBe(400);
    expect((await put({ menuItemId: ids.steak, plateMinutes: 2.5 })).status).toBe(400);
    expect((await both.call("/stations/dish", both.cook, "PUT", { siteId: ids.site, menuItemId: ids.steak, plateMinutes: 5 })).status).toBe(
      403,
    );
    expect(
      await json(await both.call("/stations/category", both.owner, "PUT", { siteId: ids.site, category: "Mains", course: "main" })),
    ).toEqual({
      changed: 1,
    });
    expect(
      await json(await both.call("/stations/category", both.owner, "PUT", { siteId: ids.site, category: "Desserts", course: "dessert" })),
    ).toEqual({
      changed: 1,
    });
    const now = await json(await both.call(`/stations?siteId=${ids.site}`, both.owner));
    expect(
      now.dishes.map((d: { name: string; course: string; plateMinutes: number; stationId: string }) => [
        d.name,
        d.course,
        d.plateMinutes,
        d.stationId,
      ]),
    ).toEqual([
      ["Penne", "main", 12, ids.pasta],
      ["Steak", "main", 20, null],
      ["Tiramisu", "dessert", null, ids.sweet],
    ]);
  });

  it("are the business's own list: a course that is taken out leaves its dishes without one", async () => {
    const keep = [{ id: "starter", name: "Starter" }, { id: "main", name: "Main course" }, { name: "Cheese" }];
    const saved = await json(await both.call("/stations/courses", both.owner, "PUT", { courses: keep }));
    expect(saved.courses.map((c: { name: string }) => c.name)).toEqual(["Starter", "Main course", "Cheese"]);
    expect((await both.call("/stations/courses", both.owner, "PUT", { courses: [{ name: "A" }, { name: "a" }] })).status).toBe(400);
    expect((await both.call("/stations/courses", both.owner, "PUT", { courses: "none" })).status).toBe(400);
    expect((await both.call("/stations/courses", both.cook, "PUT", { courses: keep })).status).toBe(403);
    const now = await json(await both.call(`/stations?siteId=${ids.site}`, both.owner));
    expect(now.dishes.map((d: { name: string; course: string | null }) => [d.name, d.course])).toEqual([
      ["Penne", "main"],
      ["Steak", "main"],
      ["Tiramisu", null],
    ]);
  });
});

describe("an order for the kitchen", () => {
  it("is booked by who may, for a table or a name, from a list without prices", async () => {
    const menu = await json(await both.call(`/orders/menu?siteId=${ids.site}`, both.cook));
    expect(menu.dishes.map((d: { name: string }) => d.name)).toEqual(["Penne", "Steak", "Tiramisu"]);
    expect(Object.keys(menu.dishes[0]).sort()).toEqual(["addons", "category", "course", "id", "name", "soldOut"]);
    expect(JSON.stringify(menu)).not.toMatch(/price|cost|cents/i);
    const book = (who: string, body: object) => both.call("/orders", who, "POST", { siteId: ids.site, ...body });
    expect((await book(both.viewer, { label: "Table 4", lines: [{ menuItemId: ids.penne }] })).status).toBe(403);
    expect((await book(both.cook, { label: "", lines: [{ menuItemId: ids.penne }] })).status).toBe(400);
    expect((await book(both.cook, { label: "Table 4", lines: [] })).status).toBe(400);
    expect((await book(both.cook, { label: "Table 4", lines: [{ menuItemId: "nope" }] })).status).toBe(400);
    expect((await book(both.cook, { label: "Table 4", lines: [{ menuItemId: ids.penne, qty: 0 }] })).status).toBe(400);
    const made = await book(both.cook, {
      label: " Table  4 ",
      note: "birthday",
      lines: [{ menuItemId: ids.penne, qty: 2, note: "no cheese" }, { menuItemId: ids.steak }, { menuItemId: ids.tiramisu, qty: 2 }],
    });
    expect(made.status, await made.clone().text()).toBe(201);
    ids.order = (await json<{ id: string }>(made)).id;
    const open = await json(await both.call(`/orders/open?siteId=${ids.site}`, both.cook));
    expect(open.orders).toHaveLength(1);
    expect(open.orders[0]).toMatchObject({ id: ids.order, label: "Table 4", note: "birthday" });
    // Booking moved no stock and sold nothing yet.
    expect(await json(await both.call(`/orders/history?siteId=${ids.site}`, both.owner))).toEqual([]);
  });

  it("shows every display the whole order, with its own dishes marked, and a line keeps what the dish was when booked", async () => {
    ids.passTv = await paired({ shows: "orders" });
    ids.pastaTv = await paired({ shows: "orders", stations: [ids.pasta] });
    ids.sweetTv = await paired({ shows: "orders", stations: [ids.sweet] });
    // The pass makes everything; the pasta station makes the pasta and the steak, which has no station.
    expect(brief((await tickets(ids.passTv!))[0]!.lines)).toEqual(["2 Penne own new", "1 Steak own new", "2 Tiramisu own new"]);
    expect(brief((await tickets(ids.pastaTv!))[0]!.lines)).toEqual(["2 Penne own new", "1 Steak own new", "2 Tiramisu other new"]);
    expect(brief((await tickets(ids.sweetTv!))[0]!.lines)).toEqual(["2 Penne other new", "1 Steak own new", "2 Tiramisu own new"]);
    const answer = await json(await screen("/tickets", ids.pastaTv!));
    expect(answer.stations).toEqual(["Pasta"]);
    expect(answer.courses.map((c: { id: string }) => c.id)).toContain("main");
    expect(JSON.stringify(answer)).not.toMatch(/price|cost|cents/i);
    // Changing the dish afterwards does not change the order under way.
    await both.call("/stations/dish", both.owner, "PUT", { siteId: ids.site, menuItemId: ids.penne, plateMinutes: 30 });
    expect((await tickets(ids.pastaTv!))[0]!.lines[0]).toMatchObject({ name: "Penne", course: "main", plateMinutes: 12 });
    expect((await screen("/tickets", (await paired({ shows: "tasks" })) as string)).status).toBe(403);
    expect((await screen("/tickets", "")).status).toBe(401);
  });

  it("opens how a dish is served only when asked for that dish: never on the list of orders, and only for an open order here", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(1)]);
    const up = await both.app.request(`${BASE}/api/kitchen/images`, {
      method: "POST",
      headers: { cookie: both.owner, origin: BASE, "content-type": "image/jpeg", "content-length": String(jpeg.length) },
      body: jpeg as Uint8Array<ArrayBuffer>,
    });
    expect(up.status, await up.clone().text()).toBe(201);
    const picture = (await json<{ id: string }>(up)).id;
    const other = (
      await json<{ id: string }>(
        await both.app.request(`${BASE}/api/kitchen/images`, {
          method: "POST",
          headers: { cookie: both.owner, origin: BASE, "content-type": "image/jpeg", "content-length": String(jpeg.length) },
          body: jpeg as Uint8Array<ArrayBuffer>,
        }),
      )
    ).id;
    const saved = await both.call(`/menu/${ids.steak}`, both.owner, "PUT", {
      name: "Steak",
      category: "Mains",
      prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
      components: [{ ingredientId: ids.water, qty: 100, unit: "ml" }],
      servingInstructions: "Slice against the grain.\nSauce on the side.",
      servingPhotos: [picture],
    });
    expect(saved.status, await saved.clone().text()).toBe(200);

    // The list of orders only says which dish has them; the words and pictures are not in it.
    const list = await json(await screen("/tickets", ids.pastaTv!));
    const lines = list.orders[0].lines as (Line & { served: boolean })[];
    expect(lines.map((l) => `${l.name} ${l.served}`)).toEqual(["Penne false", "Steak true", "Tiramisu false"]);
    expect(JSON.stringify(list)).not.toMatch(/grain|Sauce on the side/);
    expect(JSON.stringify(list)).not.toContain(picture);

    const steak = lines.find((l) => l.name === "Steak")!.id;
    const served = await screen(`/tickets/${ids.order}/lines/${steak}/served`, ids.pastaTv!);
    expect(served.status).toBe(200);
    const answer = await json(served);
    expect(answer).toEqual({ name: "Steak", instructions: "Slice against the grain.\nSauce on the side.", photos: [picture] });
    expect(JSON.stringify(answer)).not.toMatch(/price|cost|cents/i);
    // A dish without instructions answers empty; a line or an order that is not there is a 404, as is a screen that shows tasks only.
    const penne = lines.find((l) => l.name === "Penne")!.id;
    expect(await json(await screen(`/tickets/${ids.order}/lines/${penne}/served`, ids.pastaTv!))).toEqual({
      name: "Penne",
      instructions: null,
      photos: [],
    });
    expect((await screen(`/tickets/${ids.order}/lines/nope/served`, ids.pastaTv!)).status).toBe(404);
    expect((await screen(`/tickets/nope/lines/${steak}/served`, ids.pastaTv!)).status).toBe(404);
    expect((await screen(`/tickets/${ids.order}/lines/${steak}/served`, "")).status).toBe(401);
    expect((await screen(`/tickets/${ids.order}/lines/${steak}/served`, await paired({ shows: "tasks" }))).status).toBe(403);

    // The picture is served for that dish only; another picture of the business is "not there".
    const shown = await screen(`/tickets/${ids.order}/lines/${steak}/served-picture/${picture}`, ids.pastaTv!);
    expect([shown.status, shown.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
    expect((await screen(`/tickets/${ids.order}/lines/${steak}/served-picture/${other}`, ids.pastaTv!)).status).toBe(404);
    expect((await screen(`/tickets/${ids.order}/lines/${penne}/served-picture/${picture}`, ids.pastaTv!)).status).toBe(404);
    expect((await screen(`/tickets/${ids.order}/lines/${steak}/served-picture/${picture}`, "")).status).toBe(401);
  });

  it("is accepted per display with a tap, which starts the time of its own dishes only", async () => {
    const before = Date.now();
    const accepted = await json(await screen(`/tickets/${ids.order}/accept`, ids.pastaTv!, "POST"));
    expect(brief(accepted.order.lines)).toEqual(["2 Penne own accepted", "1 Steak own accepted", "2 Tiramisu other new"]);
    const at = accepted.order.lines[0].acceptedAt as number;
    expect(at).toBeGreaterThanOrEqual(before);
    // A second tap, here or at the pass, does not start the time again.
    await screen(`/tickets/${ids.order}/accept`, ids.pastaTv!, "POST");
    await screen(`/tickets/${ids.order}/accept`, ids.passTv!, "POST");
    const now = (await tickets(ids.passTv!))[0]!.lines;
    expect(now[0]!.acceptedAt).toBe(at);
    expect(brief(now)).toEqual(["2 Penne own accepted", "1 Steak own accepted", "2 Tiramisu own accepted"]);
    expect((await screen("/tickets/nope/accept", ids.pastaTv!, "POST")).status).toBe(400);
  });

  it("is done dish by dish or all at once; done books the dish as sold, once, and the order leaves a display that has nothing left", async () => {
    const lines = (await tickets(ids.pastaTv!))[0]!.lines;
    const penne = lines.find((l) => l.name === "Penne")!.id;
    const tiramisu = lines.find((l) => l.name === "Tiramisu")!.id;
    // Another station's dish is not this display's to finish.
    expect((await screen(`/tickets/${ids.order}/done`, ids.pastaTv!, "POST", { lineId: tiramisu })).status).toBe(400);
    const one = await json(await screen(`/tickets/${ids.order}/done`, ids.pastaTv!, "POST", { lineId: penne }));
    expect(brief(one.order.lines)).toEqual(["2 Penne own done", "1 Steak own accepted", "2 Tiramisu other accepted"]);
    expect((await screen(`/tickets/${ids.order}/done`, ids.pastaTv!, "POST", { lineId: penne })).status).toBe(400);
    // The rest of this display's dishes at once.
    await screen(`/tickets/${ids.order}/done`, ids.pastaTv!, "POST", {});
    expect(await tickets(ids.pastaTv!)).toEqual([]);
    expect(brief((await tickets(ids.sweetTv!))[0]!.lines)).toEqual(["2 Penne other done", "1 Steak own done", "2 Tiramisu own accepted"]);
    let sold = await json<{ name: string; qty: number }[]>(await both.call(`/orders/history?siteId=${ids.site}`, both.owner));
    expect(sold.map((e) => `${e.qty} ${e.name}`).sort()).toEqual(["1 Steak", "2 Penne"]);
    // The dessert station finishes: the order is closed for everyone, and asking again books nothing twice.
    await screen(`/tickets/${ids.order}/done`, ids.sweetTv!, "POST", {});
    await screen(`/tickets/${ids.order}/done`, ids.sweetTv!, "POST", {});
    await screen(`/tickets/${ids.order}/done`, ids.passTv!, "POST", {});
    expect(await tickets(ids.passTv!)).toEqual([]);
    expect((await json(await both.call(`/orders/open?siteId=${ids.site}`, both.cook))).orders).toEqual([]);
    sold = await json(await both.call(`/orders/history?siteId=${ids.site}`, both.owner));
    expect(sold.map((e) => `${e.qty} ${e.name}`).sort()).toEqual(["1 Steak", "2 Penne", "2 Tiramisu"]);
    // The dessert display's own history has the tiramisu and the steak, which has no station.
    const mine = await json<{ orders: { name: string }[] }>(await screen("/orders", ids.sweetTv!));
    expect(mine.orders.map((o) => o.name).sort()).toEqual(["Steak", "Tiramisu"]);
  });

  it("is corrected from a display: how many, a dish taken off, the accept taken back; never a dish that is done or another station's", async () => {
    const made = await both.call("/orders", both.cook, "POST", {
      siteId: ids.site,
      label: "Table 9",
      lines: [{ menuItemId: ids.penne, qty: 2 }, { menuItemId: ids.steak }, { menuItemId: ids.tiramisu }],
    });
    const order = (await json<{ id: string }>(made)).id;
    const correct = (cookie: string, body: object) => screen(`/tickets/${order}/correct`, cookie, "POST", body);
    await screen(`/tickets/${order}/accept`, ids.pastaTv!, "POST");
    const lines = (await tickets(ids.pastaTv!))[0]!.lines;
    const [penne, steak, tiramisu] = ["Penne", "Steak", "Tiramisu"].map((n) => lines.find((l) => l.name === n)!.id);
    // Not another station's dish, not a number that is no amount, not from a tasks-only screen.
    expect((await correct(ids.pastaTv!, { lines: [{ lineId: tiramisu, qty: 3 }] })).status).toBe(400);
    expect((await correct(ids.pastaTv!, { lines: [{ lineId: penne, qty: 0 }] })).status).toBe(400);
    expect((await correct(ids.pastaTv!, { lines: "all" })).status).toBe(400);
    expect((await correct("", {})).status).toBe(401);
    // Three penne instead of two, and the accept taken back: the time will start again at the next accept.
    const changed = await json(await correct(ids.pastaTv!, { unaccept: true, lines: [{ lineId: penne, qty: 3 }] }));
    expect(brief(changed.order.lines)).toEqual(["3 Penne own new", "1 Steak own new", "1 Tiramisu other new"]);
    // The steak is done, so it was sold and can't be changed here any more.
    await screen(`/tickets/${order}/done`, ids.pastaTv!, "POST", { lineId: steak });
    expect((await correct(ids.pastaTv!, { lines: [{ lineId: steak, remove: true }] })).status).toBe(400);
    // The penne is taken off: this display has nothing left, the dessert station still has its dish.
    const off = await json(await correct(ids.pastaTv!, { lines: [{ lineId: penne, remove: true }] }));
    expect(brief(off.order.lines)).toEqual(["1 Steak own done", "1 Tiramisu other new"]);
    expect(await tickets(ids.pastaTv!)).toEqual([]);
    expect(brief((await tickets(ids.sweetTv!))[0]!.lines)).toEqual(["1 Steak own done", "1 Tiramisu own new"]);
    // The last dish taken off closes the order; only the steak was ever sold.
    expect((await json(await correct(ids.sweetTv!, { lines: [{ lineId: tiramisu, remove: true }] }))).order).toBeNull();
    expect((await json(await both.call(`/orders/open?siteId=${ids.site}`, both.cook))).orders).toEqual([]);
    const sold = await json<{ name: string; qty: number }[]>(await both.call(`/orders/history?siteId=${ids.site}`, both.owner));
    expect(sold.map((e) => `${e.qty} ${e.name}`).sort()).toEqual(["1 Steak", "1 Steak", "2 Penne", "2 Tiramisu"]);
  });
});

/*
 * Amendment "correct, wait and out of stock": add-ons of a dish (an ingredient and an amount, taken from the stock with the dish),
 * extra wait and out of stock said from a display, and the notice that goes to the person who booked the order first.
 */
describe("correcting an order, and what the kitchen tells front of house", () => {
  const allNotices = async (who: string) =>
    (
      await json<{
        notices: { id: string; kind: string; dish: string; label: string; minutes: number | null; mine: boolean; everyone: boolean }[];
      }>(await both.call(`/orders/notices?siteId=${ids.site}`, who))
    ).notices;
  /** The notices about the order of Table 3 (the corrections of another order leave their own). */
  const notices = async (who: string) => (await allNotices(who)).filter((n) => n.label === "Table 3");
  const level = async () => {
    const stock = await json<{ items: { name: string; total: number }[] }>(await both.call(`/stock?site=${ids.site}`, both.owner));
    return stock.items.find((i) => i.name === "Cheese")?.total;
  };

  it("gives a dish add-ons that name an ingredient and an amount; a list on the phone carries their names only", async () => {
    const { call, owner } = both;
    ids.cheese = (await json<{ id: string }>(await call("/ingredients", owner, "POST", { name: "Cheese" }))).id;
    const loc = await json<{ id: string }>(await call("/stock/locations", owner, "POST", { name: "Fridge", siteId: ids.site }));
    const item = await call("/stock/items", owner, "POST", {
      ingredientId: ids.cheese,
      unit: "g",
      locationIds: [loc.id],
      siteId: ids.site,
    });
    expect(item.status, await item.clone().text()).toBe(201);
    ids.cheeseItem = (await json<{ id: string }>(item)).id;
    expect(
      (await call("/stock/counts", owner, "POST", { counts: [{ itemId: ids.cheeseItem, locationId: loc.id, qty: 1000 }] })).status,
    ).toBeLessThan(300);

    const put = (who: string, addons: unknown) => call("/stations/dish", who, "PUT", { siteId: ids.site, menuItemId: ids.penne, addons });
    expect((await put(both.cook, [])).status).toBe(403);
    expect((await put(owner, "cheese")).status).toBe(400);
    expect((await put(owner, [{ name: "Extra cheese", ingredientId: "nope", qty: 30, unit: "g" }])).status).toBe(400);
    expect((await put(owner, [{ name: "Extra cheese", ingredientId: ids.cheese, qty: 0, unit: "g" }])).status).toBe(400);
    expect((await put(owner, [{ name: "Extra cheese", ingredientId: ids.cheese, qty: 30, unit: "handful" }])).status).toBe(400);
    expect(
      (
        await put(owner, [
          { name: "Extra cheese", ingredientId: ids.cheese, qty: 30, unit: "g" },
          { name: "Double cheese", ingredientId: ids.cheese, qty: 60, unit: "g" },
        ])
      ).status,
    ).toBe(200);
    const back = await json(await call(`/stations?siteId=${ids.site}`, owner));
    const penne = back.dishes.find((d: { name: string }) => d.name === "Penne");
    expect(penne.addons.map((a: { name: string; qty: number; unit: string }) => `${a.name} ${a.qty} ${a.unit}`)).toEqual([
      "Extra cheese 30 g",
      "Double cheese 60 g",
    ]);
    ids.extra = penne.addons[0].id;
    ids.double = penne.addons[1].id;
    expect(back.ingredients.some((i: { name: string }) => i.name === "Cheese")).toBe(true);
    expect(JSON.stringify(back)).not.toMatch(/cents|price/i);
    const menu = await json(await call(`/orders/menu?siteId=${ids.site}`, both.cook));
    expect(menu.dishes.find((d: { name: string }) => d.name === "Penne").addons).toEqual([
      { id: ids.extra, name: "Extra cheese" },
      { id: ids.double, name: "Double cheese" },
    ]);
  });

  it("books and corrects add-ons, and Done takes the add-on's ingredient from the stock for every portion", async () => {
    const made = await both.call("/orders", both.cook, "POST", {
      siteId: ids.site,
      label: "Table 9",
      lines: [
        { menuItemId: ids.penne, qty: 2, addons: [ids.extra, "not-one"] },
        { menuItemId: ids.steak, qty: 1, addons: [ids.extra] },
      ],
    });
    expect(made.status).toBe(201);
    ids.order9 = (await json<{ id: string }>(made)).id;
    type L = Line & { addons: { id: string; name: string }[]; addonChoices: { id: string }[]; extraMinutes: number; outAt: number | null };
    const mine = async () => (await tickets(ids.pastaTv!)).find((o) => o.id === ids.order9)!.lines as L[];
    let lines = await mine();
    const penne = lines.find((l) => l.name === "Penne")!;
    // Only what the dish offers is kept: the steak has no add-ons.
    expect(penne.addons).toEqual([{ id: ids.extra, name: "Extra cheese" }]);
    expect(penne.addonChoices.map((a) => a.id)).toEqual([ids.extra, ids.double]);
    expect(lines.find((l) => l.name === "Steak")!.addons).toEqual([]);
    expect(JSON.stringify(lines)).not.toMatch(/ingredientId|cents|price/i);

    // Correct: the whole list as it should be now, with how many.
    const correct = (body: object) => screen(`/tickets/${ids.order9}/correct`, ids.pastaTv!, "POST", body);
    expect((await correct({ lines: [{ lineId: penne.id }] })).status).toBe(400);
    expect((await correct({ lines: [{ lineId: penne.id, addons: "all" }] })).status).toBe(400);
    expect((await correct({ lines: [{ lineId: penne.id, qty: 3, addons: [ids.double] }] })).status).toBe(200);
    lines = await mine();
    expect(lines.find((l) => l.name === "Penne")!.addons).toEqual([{ id: ids.double, name: "Double cheese" }]);
    // What the kitchen changed for a guest is told to the person who booked the order, and to the others only when it is not confirmed.
    const changed = (await allNotices(both.cook)).filter((n) => n.kind === "changed");
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((n) => n.dish === "Penne" && n.mine && !n.everyone)).toBe(true);
    expect((await allNotices(both.manager)).filter((n) => n.kind === "changed")).toEqual([]);

    // Done: 3 portions with 60 g each leave 1000 - 180 g.
    expect(await level()).toBe(1000);
    expect((await screen(`/tickets/${ids.order9}/done`, ids.pastaTv!, "POST", { lineId: penne.id })).status).toBe(200);
    expect(await level()).toBe(820);
    // Asked again, nothing comes off twice.
    await screen(`/tickets/${ids.order9}/done`, ids.pastaTv!, "POST", {});
    expect(await level()).toBe(820);
  });

  it("adds wait to a dish from a display and tells the person who booked the order; the others get it when it is not confirmed in time", async () => {
    const made = await both.call("/orders", both.cook, "POST", {
      siteId: ids.site,
      label: "Table 3",
      lines: [
        { menuItemId: ids.penne, qty: 1 },
        { menuItemId: ids.steak, qty: 1 },
      ],
    });
    ids.order3 = (await json<{ id: string }>(made)).id;
    const lines = (await tickets(ids.pastaTv!)).find((o) => o.id === ids.order3)!.lines;
    ids.penne3 = lines.find((l) => l.name === "Penne")!.id;
    ids.steak3 = lines.find((l) => l.name === "Steak")!.id;
    const wait = (cookie: string, body: object) => screen(`/tickets/${ids.order3}/wait`, cookie, "POST", body);
    // Only a display's own dishes, whole minutes, never under what was added.
    expect((await wait(ids.sweetTv!, { lineId: ids.penne3, minutes: 5 })).status).toBe(400);
    expect((await wait(ids.pastaTv!, { lineId: ids.penne3, minutes: 2.5 })).status).toBe(400);
    expect((await wait(ids.pastaTv!, { lineId: ids.penne3, minutes: -5 })).status).toBe(400);
    expect((await wait(ids.pastaTv!, { lineId: ids.penne3, minutes: 5 })).status).toBe(200);
    const again = await json(await wait(ids.pastaTv!, { lineId: ids.penne3, minutes: 10 }));
    expect(again.order.lines.find((l: { id: string }) => l.id === ids.penne3).extraMinutes).toBe(15);

    // One notice with the total, for the cook who booked it; the manager books orders too but is not told yet.
    const mine = await notices(both.cook);
    expect(mine.map((n) => [n.kind, n.dish, n.label, n.minutes, n.mine])).toEqual([["wait", "Penne", "Table 3", 15, true]]);
    expect(await notices(both.manager)).toEqual([]);
    expect((await both.call(`/orders/notices?siteId=${ids.site}`, both.viewer)).status).toBe(403);

    // Not confirmed within the business's minutes (2 to start with): the others get it too, marked as not theirs.
    await both.db.kysely
      .updateTable("kitchen_order_notices")
      .set({ created_at: Date.now() - 3 * 60_000 })
      .where("id", "=", mine[0]!.id)
      .execute();
    expect((await notices(both.manager)).map((n) => [n.dish, n.mine])).toEqual([["Penne", false]]);
    // A longer time to confirm, set in the back office, takes it back from them.
    expect((await both.call("/stations/notice", both.cook, "PUT", { minutes: 10 })).status).toBe(403);
    expect((await both.call("/stations/notice", both.owner, "PUT", { minutes: 0 })).status).toBe(400);
    expect((await both.call("/stations/notice", both.owner, "PUT", { minutes: 10 })).status).toBe(200);
    expect((await json(await both.call(`/stations?siteId=${ids.site}`, both.owner))).noticeMinutes).toBe(10);
    expect(await notices(both.manager)).toEqual([]);
    expect((await both.call("/stations/notice", both.owner, "PUT", { minutes: 2 })).status).toBe(200);

    // One tap by anyone who got it confirms it for all.
    expect((await both.call(`/orders/notices/${mine[0]!.id}/seen`, both.viewer, "POST")).status).toBe(403);
    expect((await both.call(`/orders/notices/${mine[0]!.id}/seen`, both.manager, "POST")).status).toBe(200);
    expect((await both.call("/orders/notices/nope/seen", both.manager, "POST")).status).toBe(404);
    expect(await notices(both.cook)).toEqual([]);
    expect(await notices(both.manager)).toEqual([]);

    // Wait taken back before anyone confirmed leaves no notice.
    await wait(ids.pastaTv!, { lineId: ids.steak3, minutes: 5 });
    expect((await notices(both.cook)).length).toBe(1);
    await wait(ids.pastaTv!, { lineId: ids.steak3, minutes: -5 });
    expect(await notices(both.cook)).toEqual([]);
  });

  it("says a dish is out of stock from a display: it is not made, the menu marks it sold out, and the booker is told", async () => {
    const out = (cookie: string, body: object) => screen(`/tickets/${ids.order3}/out`, cookie, "POST", body);
    expect((await out(ids.sweetTv!, { lineId: ids.penne3 })).status).toBe(400);
    expect((await out(ids.pastaTv!, { lineId: ids.penne3, out: "yes" })).status).toBe(400);
    const done = await json(await out(ids.pastaTv!, { lineId: ids.penne3 }));
    expect(typeof done.order.lines.find((l: { id: string }) => l.id === ids.penne3).outAt).toBe("number");
    const soldOut = async () =>
      (await json(await both.call(`/orders/menu?siteId=${ids.site}`, both.cook))).dishes.find((d: { name: string }) => d.name === "Penne")
        .soldOut;
    expect(await soldOut()).toBe(true);
    expect((await notices(both.cook)).map((n) => [n.kind, n.dish, n.label])).toEqual([["out", "Penne", "Table 3"]]);
    // Out of stock touches other guests too: everyone who books orders is told at once, not only the person who booked this order.
    expect((await notices(both.manager)).map((n) => [n.kind, n.dish, n.everyone])).toEqual([["out", "Penne", true]]);
    // It can't be marked done or accepted any more, and "All done" leaves it alone: nothing is sold.
    expect((await screen(`/tickets/${ids.order3}/done`, ids.pastaTv!, "POST", { lineId: ids.penne3 })).status).toBe(400);

    // In stock again before anyone confirmed: the notice is taken back, the dish is made and on the menu again.
    expect((await out(ids.pastaTv!, { lineId: ids.penne3, out: false })).status).toBe(200);
    expect(await soldOut()).toBe(false);
    expect(await notices(both.cook)).toEqual([]);

    // Out of stock, confirmed, then in stock again: that is a message of its own.
    await out(ids.pastaTv!, { lineId: ids.penne3 });
    const told = await notices(both.cook);
    expect((await both.call(`/orders/notices/${told[0]!.id}/seen`, both.cook, "POST")).status).toBe(200);
    await out(ids.pastaTv!, { lineId: ids.penne3, out: false });
    expect((await notices(both.cook)).map((n) => n.kind)).toEqual(["back"]);

    // Out of stock is the end of a dish: with the steak done, the order is closed although the penne was never made.
    await out(ids.pastaTv!, { lineId: ids.penne3 });
    expect((await screen(`/tickets/${ids.order3}/done`, ids.pastaTv!, "POST", {})).status).toBe(200);
    expect((await tickets(ids.pastaTv!)).some((o) => o.id === ids.order3)).toBe(false);
    expect(
      (await json(await both.call(`/orders/open?siteId=${ids.site}`, both.cook))).orders.some((o: { id: string }) => o.id === ids.order3),
    ).toBe(false);
    const sold = await json<{ name: string; qty: number }[]>(await both.call(`/orders/history?siteId=${ids.site}`, both.owner));
    expect(
      sold
        .filter((e) => e.name === "Penne")
        .map((e) => e.qty)
        .sort(),
    ).toEqual([2, 3]);
    await both.call(`/menu/${ids.penne}/sold-out`, both.owner, "PUT", { soldOut: false });
  });
});
