import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import {
  CONTRACT_VERSION,
  menuVersionSchema,
  problems,
  sampleOrderSent,
  sampleSaleClosed,
  simulateService,
  tillClient,
  tillSettingsSchema,
  type EventAnswer,
  type OrderChanged,
  type OrderSent,
  type SaleClosed,
} from "@foodcost/till-contract";
import { BASE, install, PASSWORD, type Install } from "./shift-install.ts";

/*
 * The hub of our own till against the real server (ADR 0011): enrolled with a code, it reads its site's settings and menu and
 * sends orders and sales in the till contract's shapes. An order reaches the kitchen, a sale is kept as a figure, the same event
 * twice is recorded once, and nothing a till sends is acted on unless it fits the contract.
 */
let both: Install;
const ids: Record<string, string> = {};
let token = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const hub = (path: string, method = "GET", body?: unknown, auth: string | null = token, extra: Record<string, string> = {}) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return both.app.request(`${BASE}/api/till/v1${path}`, {
    method,
    headers: {
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      ...(text === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }),
      ...extra,
    },
    ...(text === undefined ? {} : { body: text }),
  });
};
const send = async (...events: unknown[]) => (await json<EventAnswer>(await hub("/events", "POST", { events }))).results;
const uuid = (n: number) => `7a000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyOf = async () => (await both.db.kysely.selectFrom("companies").select("id").executeTakeFirstOrThrow()).id;

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const dish = async (name: string) => {
    const r = await call("/menu", owner, "POST", {
      name,
      prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
      components: [],
    });
    expect(r.status, await r.clone().text()).toBe(201);
    return (await json<{ id: string }>(r)).id;
  };
  ids.steak = await dish("Steak");
  ids.water = await dish("Water");
  await withCompany(both.db, await companyOf(), async (s) => {
    await s.insertInto("departments", { id: "dep-food", code: "1", name: "Food", position: 1, archived_at: null, created_at: 1 }).execute();
    await s.updateTable("menu_items").set({ product_code: "10006", department_id: "dep-food" }).where("id", "=", ids.steak!).execute();
    await s.updateTable("menu_items").set({ product_code: "20001", department_id: "dep-food" }).where("id", "=", ids.water!).execute();
  });
  expect((await call("/menu-versions", owner, "POST", { siteId: ids.site })).status).toBe(201);
}, 60_000);
afterAll(async () => both.db.close());

describe("enrolling a hub", () => {
  it("answers nothing without a token, and a code typed in the back office hands the hub its token once", async () => {
    expect((await hub("/site", "GET", undefined, null)).status).toBe(401);
    expect((await hub("/site", "GET", undefined, "fcd_not-a-real-token")).status).toBe(401);

    const pair = await json<{ code: string; secret: string; contract: string }>(await hub("/pair", "POST", undefined, null));
    expect(pair.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(pair.contract).toBe(CONTRACT_VERSION);
    expect(await json(await hub("/pair/poll", "POST", { secret: pair.secret }, null))).toEqual({ state: "waiting" });

    // A cook may not enrol a till; whoever may change devices can.
    expect((await both.call("/tills", both.cook, "POST", { code: pair.code, siteId: ids.site, name: "Counter" })).status).toBe(403);
    const wrong = await both.call("/tills", both.owner, "POST", { code: "ZZZZZZ", siteId: ids.site, name: "Counter" });
    expect(wrong.status).toBe(400);
    const made = await both.call("/tills", both.owner, "POST", { code: pair.code, siteId: ids.site, name: "Counter" });
    expect(made.status, await made.clone().text()).toBe(201);
    ids.hub = (await json<{ id: string }>(made)).id;

    const got = await json<{ state: string; token: string }>(await hub("/pair/poll", "POST", { secret: pair.secret }, null));
    expect(got.state).toBe("paired");
    token = got.token;
    expect(await json(await hub("/pair/poll", "POST", { secret: pair.secret }, null))).toEqual({ state: "expired" });
  });

  it("makes the site an own-till site, lists the hub as a till and not as a screen, and gives a site one hub", async () => {
    const site = await both.db.kysely.selectFrom("sites").select("fiscal_mode").where("id", "=", ids.site!).executeTakeFirstOrThrow();
    expect(site.fiscal_mode).toBe("own_till");
    expect((await json(await both.call("/tills", both.owner))).tills).toMatchObject([{ id: ids.hub, name: "Counter", siteId: ids.site }]);
    expect((await json(await both.call("/screens", both.owner))).screens).toEqual([]);
    // Not removable as a screen either.
    expect((await both.call(`/screens/${ids.hub}`, both.owner, "DELETE")).status).toBe(404);
    const pair = await json<{ code: string }>(await hub("/pair", "POST", undefined, null));
    const second = await both.call("/tills", both.owner, "POST", { code: pair.code, siteId: ids.site, name: "Second" });
    expect(second.status).toBe(400);
    expect((await json(second)).error).toBe("This site already has a till. Remove that one first.");
  });

  it("a screen's token opens nothing here", async () => {
    const screen = (path: string, cookie: string, body?: unknown) =>
      both.app.request(`${BASE}/api/screen${path}`, {
        method: "POST",
        headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const p = await json<{ code: string; secret: string }>(await screen("/pair", ""));
    expect(
      (await both.call("/screens", both.owner, "POST", { code: p.code, siteId: ids.site, name: "Wall", mode: "menu", config: {} })).status,
    ).toBe(201);
    const cookie = (await screen("/pair/poll", "", { secret: p.secret })).headers.getSetCookie()[0]!;
    const screenToken = decodeURIComponent(cookie.split(";")[0]!.split("=")[1]!);
    expect(screenToken.startsWith("fcd_")).toBe(true);
    expect((await hub("/site", "GET", undefined, screenToken)).status).toBe(401);
  });
});

describe("what a hub reads", () => {
  it("its site's settings in the contract's shape", async () => {
    const r = await hub("/site");
    expect(r.status).toBe(200);
    const settings = await json(r);
    expect(problems(tillSettingsSchema, settings)).toEqual([]);
    expect(settings).toMatchObject({
      siteId: ids.site,
      companyName: "Bistro",
      currency: "EUR",
      cash: true,
      latestMenuVersion: 1,
      receiptAddress: [],
    });
  });

  it("a menu version as the bytes that were published, with their checksum as the ETag", async () => {
    const r = await hub("/menu/latest");
    expect(r.status).toBe(200);
    const text = await r.text();
    const etag = r.headers.get("etag")!;
    expect(etag).toBe(`"${createHash("sha256").update(text).digest("hex")}"`);
    const menu = JSON.parse(text) as { number: number; products: { code: string }[] };
    expect(problems(menuVersionSchema, menu)).toEqual([]);
    expect(menu.products.map((p) => p.code)).toEqual(["10006", "20001"]);
    expect(text).toBe(await (await hub("/menu/1")).text());
    expect((await hub("/menu/latest", "GET", undefined, token, { "if-none-match": etag })).status).toBe(304);
    expect((await hub("/menu/2")).status).toBe(404);
    expect((await hub("/menu/x")).status).toBe(404);
  });
});

describe("what a hub sends", () => {
  const order: OrderSent = {
    ...sampleOrderSent,
    eventId: uuid(1),
    orderId: uuid(2),
    at: Date.now() - 60_000,
    lines: [{ lineId: uuid(3), productId: "", quantity: 2, note: "one rare" }],
  };
  const lines = () =>
    both.db.kysely
      .selectFrom("kitchen_order_lines")
      .select(["id", "name", "qty", "note", "removed_at"])
      .where("order_id", "=", order.orderId)
      .execute();

  it("an order reaches the kitchen once, however often it is sent", async () => {
    order.lines[0]!.productId = ids.steak!;
    expect(await send(order)).toEqual([{ eventId: uuid(1), status: "recorded", reason: null }]);
    expect(await send(order)).toEqual([{ eventId: uuid(1), status: "duplicate", reason: null }]);
    expect(await lines()).toEqual([{ id: uuid(3), name: "Steak", qty: 2, note: "one rare", removed_at: null }]);
    const open = await json(await both.call(`/orders/open?siteId=${ids.site}`, both.owner));
    expect(JSON.stringify(open)).toContain("Table 4");
    expect(JSON.stringify(open)).not.toMatch(/price|cents/i);
  });

  it("a change before the kitchen made it changes the order; the last dish taken off closes it", async () => {
    const change = (n: number, quantity: number): OrderChanged => ({
      eventId: uuid(n),
      type: "order.changed",
      at: Date.now(),
      training: false,
      orderId: order.orderId,
      lines: [{ lineId: uuid(3), quantity }],
    });
    expect((await send(change(10, 1)))[0]!.status).toBe("recorded");
    expect((await lines())[0]!.qty).toBe(1);
    expect((await send(change(10, 1)))[0]!.status).toBe("duplicate");
    expect((await send(change(11, 0)))[0]!.status).toBe("recorded");
    expect((await lines())[0]!.removed_at).not.toBeNull();
    const closed = await both.db.kysely
      .selectFrom("kitchen_orders")
      .select("closed_at")
      .where("id", "=", order.orderId)
      .executeTakeFirstOrThrow();
    expect(closed.closed_at).not.toBeNull();
    expect(await send({ ...change(12, 1), orderId: uuid(999) })).toEqual([
      { eventId: uuid(12), status: "refused", reason: "That order was never sent to this site's kitchen." },
    ]);
  });

  it("a sale is kept as a figure, and only its lines that never went to the kitchen are booked as sold now", async () => {
    const sale: SaleClosed = {
      ...sampleSaleClosed,
      eventId: uuid(20),
      saleId: uuid(21),
      at: Date.now() - 1000,
      staffId: null,
      lines: [
        { ...sampleSaleClosed.lines[0]!, lineId: uuid(22), productId: ids.steak!, orderLineId: uuid(3) },
        { ...sampleSaleClosed.lines[1]!, lineId: uuid(23), productId: ids.water!, orderLineId: null },
      ],
    };
    expect(await send(sale)).toEqual([{ eventId: uuid(20), status: "recorded", reason: null }]);
    expect(await send(sale)).toEqual([{ eventId: uuid(20), status: "duplicate", reason: null }]);
    const events = await both.db.kysely
      .selectFrom("events")
      .select(["id", "type", "business_date", "device_id", "payload"])
      .where("id", "in", [uuid(20), uuid(22), uuid(23)])
      .orderBy("id")
      .execute();
    expect(events.map((e) => [e.id, e.type])).toEqual([
      [uuid(20), "till.sale"],
      [uuid(23), "sale.recorded"],
    ]);
    expect(events[0]).toMatchObject({ business_date: "2026-12-15", device_id: ids.hub });
    expect(JSON.parse(events[0]!.payload)).toMatchObject({
      ticketNumber: "1042",
      totalCents: 3500,
      payments: [{ method: "card", amountCents: 3500 }],
    });
    expect(JSON.parse(events[1]!.payload)).toMatchObject({ menuItemId: ids.water, qty: 2 });
  });

  it("a refund is kept as a figure too and books nothing as sold", async () => {
    const refund: SaleClosed = {
      ...sampleSaleClosed,
      eventId: uuid(50),
      saleId: uuid(51),
      kind: "refund",
      refundOf: uuid(21),
      at: Date.now() - 500,
      staffId: null,
      totalCents: 900,
      lines: [{ ...sampleSaleClosed.lines[1]!, lineId: uuid(52), productId: ids.water!, orderLineId: null }],
      payments: [{ method: "card", amountCents: 900 }],
    };
    expect(await send(refund)).toEqual([{ eventId: uuid(50), status: "recorded", reason: null }]);
    const events = await both.db.kysely
      .selectFrom("events")
      .select(["id", "type"])
      .where("id", "in", [uuid(50), uuid(52)])
      .execute();
    expect(events).toEqual([{ id: uuid(50), type: "till.sale" }]);
  });

  it("answers per event: training is ignored, and what does not fit the contract is refused with the reason", async () => {
    const results = await send(
      { ...order, eventId: uuid(30), orderId: uuid(31), training: true, lines: [{ ...order.lines[0]!, lineId: uuid(32) }] },
      { ...order, eventId: uuid(33), orderId: uuid(34), lines: [{ ...order.lines[0]!, lineId: uuid(35), productId: "no-such-dish" }] },
      { ...order, eventId: uuid(36), orderId: uuid(37), lines: [{ ...order.lines[0]!, lineId: uuid(38), priceCents: 900 }] },
      { ...sampleSaleClosed, eventId: uuid(39), saleId: uuid(40), totalCents: 1 },
      { eventId: uuid(41), type: "drawer.opened" },
      "nonsense",
    );
    expect(results).toEqual([
      { eventId: uuid(30), status: "ignored", reason: null },
      { eventId: uuid(33), status: "refused", reason: "One of the dishes is no longer on the menu." },
      { eventId: uuid(36), status: "refused", reason: "lines[0].priceCents is not part of the contract." },
      { eventId: uuid(39), status: "refused", reason: "The lines do not add up to the total." },
      { eventId: uuid(41), status: "refused", reason: "This server does not know that kind of event." },
      { eventId: null, status: "refused", reason: "This server does not know that kind of event." },
    ]);
    // Nothing of the training order or the refused ones was booked.
    const booked = await both.db.kysely
      .selectFrom("kitchen_orders")
      .select("id")
      .where("id", "in", [uuid(31), uuid(34), uuid(37)])
      .execute();
    expect(booked).toEqual([]);
  });

  it("refuses a body that is no list, too many events at once, and a body without a length", async () => {
    expect((await hub("/events", "POST", { events: "x" })).status).toBe(400);
    expect((await hub("/events", "POST", { events: Array.from({ length: 101 }, () => ({})) })).status).toBe(413);
    const bare = await both.app.request(`${BASE}/api/till/v1/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"events":[]}'));
          c.close();
        },
      }),
      // @ts-expect-error Node needs this for a streamed body
      duplex: "half",
    });
    expect(bare.status).toBe(411);
  });
});

describe("the simulator", () => {
  it("talks to the real routes through the contract's own client: a table's order and sale are both recorded", async () => {
    const client = tillClient(BASE, async (url, init) => both.app.request(url, init));
    const site = await client.site(token);
    expect(site.latestMenuVersion).toBe(1);
    const menu = (await client.menu(token, "latest"))!;
    expect(await client.menu(token, 9)).toBeNull();
    let n = 100;
    // Stations and courses are not set here, so the pretend table's dishes never go to the kitchen: the sale books them.
    const made = simulateService(menu, {
      at: Date.now() - 5000,
      businessDate: "2026-12-15",
      random: () => 0.6,
      newId: () => uuid(++n),
      minutesToPay: 0,
    })!;
    expect(made.order).toBeNull();
    expect((await client.send(token, [made.sale])).results).toEqual([{ eventId: made.sale.eventId, status: "recorded", reason: null }]);
    const sold = await both.db.kysely
      .selectFrom("events")
      .select("id")
      .where(
        "id",
        "in",
        made.sale.lines.map((l) => l.lineId),
      )
      .execute();
    expect(sold.length).toBe(made.sale.lines.length);
    await expect(tillClient(BASE, async (url, init) => both.app.request(url, init)).site("fcd_nope")).rejects.toMatchObject({
      status: 401,
    });
  });
});

describe("removing a hub", () => {
  it("asks for the password again, and the hub is then shut out", async () => {
    expect((await both.call(`/tills/${ids.hub}`, both.cook, "DELETE")).status).toBe(403);
    const first = await both.call(`/tills/${ids.hub}`, both.owner, "DELETE");
    expect(first.status).not.toBe(200);
    expect((await both.call("/confirm-password", both.owner, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await both.call(`/tills/${ids.hub}`, both.owner, "DELETE")).status).toBe(200);
    expect((await both.call(`/tills/${ids.hub}`, both.owner, "DELETE")).status).toBe(404);
    expect((await hub("/site")).status).toBe(401);
    expect((await json(await both.call("/tills", both.owner))).tills).toEqual([]);
  });
});
