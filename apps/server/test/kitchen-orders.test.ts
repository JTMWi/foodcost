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
    expect(Object.keys(menu.dishes[0]).sort()).toEqual(["category", "course", "id", "name", "soldOut"]);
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
