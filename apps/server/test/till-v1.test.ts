import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany } from "@foodcost/db";
import {
  CONTRACT_VERSION,
  kitchenStateSchema,
  menuVersionSchema,
  problems,
  sampleOrderReleased,
  sampleOrderSent,
  sampleSaleClosed,
  sampleCashCounted,
  simulateService,
  tillClient,
  tillSettingsSchema,
  tillStaffSchema,
  type ClockPunch,
  type EventAnswer,
  type KitchenState,
  type TillStaff,
  type OrderChanged,
  type OrderReleased,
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
  both = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 7).toString("base64")));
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
    await s.insertInto("menu_groups", { id: "grp-food", code: "1", name: "Food", position: 1, archived_at: null, created_at: 1 }).execute();
    await s.updateTable("menu_items").set({ product_code: "10006", menu_group_id: "grp-food" }).where("id", "=", ids.steak!).execute();
    await s.updateTable("menu_items").set({ product_code: "20001", menu_group_id: "grp-food" }).where("id", "=", ids.water!).execute();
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

  it("how Training is shown and how the screen is arranged, set per site by a manager, and who counts as a till manager", async () => {
    const standard = await json(await hub("/site"));
    expect(standard.trainingDisplay).toBe("band");
    expect(standard.layout).toEqual({ preset: "standard", tabs: ["order", "tables", "tickets"] });
    const put = (who: string, body: unknown) => both.call("/tills/display", who, "PUT", body);
    const mine = { siteId: ids.site, trainingDisplay: "background", preset: "ticket_left", tabs: ["tickets", "order"] };
    expect((await put(both.cook, mine)).status).toBe(403);
    expect((await put(both.manager, { ...mine, trainingDisplay: "red" })).status).toBe(400);
    expect((await put(both.manager, { ...mine, preset: "wild" })).status).toBe(400);
    expect((await put(both.manager, { ...mine, siteId: "nowhere" })).status).toBe(400);
    expect((await put(both.manager, mine)).status).toBe(200);
    const settings = await json(await hub("/site"));
    expect(problems(tillSettingsSchema, settings)).toEqual([]);
    expect(settings.trainingDisplay).toBe("background");
    // The tab left out comes back at the end: a tab is never lost.
    expect(settings.layout).toEqual({ preset: "ticket_left", tabs: ["tickets", "order", "tables"] });
    expect((await both.call(`/tills/display?siteId=${ids.site}`, both.cook)).status).toBe(403);
    const read = await json(await both.call(`/tills/display?siteId=${ids.site}`, both.manager));
    expect(read.mayChange).toBe(true);

    // The presets of contract 0.12.0 go only to a hub that says it reads them; an older one is told `standard`.
    for (const preset of ["compact", "list", "wide_ticket"]) expect((await put(both.manager, { ...mine, preset })).status).toBe(200);
    expect((await put(both.manager, { ...mine, preset: "list" })).status).toBe(200);
    const sees = async (version?: string) =>
      (await json(await hub("/site", "GET", undefined, token, version ? { "x-till-contract": version } : {}))).layout.preset;
    expect(await sees()).toBe("standard");
    expect(await sees("0.11.0")).toBe("standard");
    expect(await sees("0.12.0")).toBe("list");
    expect(await sees("1.0.0")).toBe("list");
    expect(await sees("nonsense")).toBe("standard");
    expect((await put(both.manager, mine)).status).toBe(200);

    // A person is a till manager when their login may change devices.
    expect((await both.call("/apps", both.owner, "PUT", { shifts: true })).status).toBe(200);
    const made = async (name: string, userId: string | undefined) =>
      (await json<{ id: string }>(await both.call("/people", both.owner, "POST", { name, userId }))).id;
    const person = await made("Mia", both.userIds.manager);
    const cook = await made("Cy", both.userIds.cook);
    const staff = (await json<TillStaff>(await hub("/staff"))).staff;
    expect(staff.find((p) => p.staffId === person)!.manager).toBe(true);
    expect(staff.find((p) => p.staffId === cook)!.manager).toBe(false);
    expect((await both.call("/apps", both.owner, "PUT", { shifts: false })).status).toBe(200);
  });

  it("the establishment unit number as ten digits, whatever way it was typed, and null when it is not one", async () => {
    expect((await json(await hub("/site"))).establishmentNumber).toBeNull();
    for (const [typed, sent] of [
      [" 2.123.456.789 ", "2123456789"],
      ["2123 456 789", "2123456789"],
      ["2.123.456", null],
      ["BE2123456789", null],
    ] as const) {
      expect((await both.call(`/sites/${ids.site}`, both.owner, "PATCH", { establishmentNumber: typed })).status).toBe(200);
      const settings = await json(await hub("/site"));
      expect(problems(tillSettingsSchema, settings), typed).toEqual([]);
      expect(settings.establishmentNumber, typed).toBe(sent);
    }
    expect((await both.call(`/sites/${ids.site}`, both.owner, "PATCH", { establishmentNumber: "" })).status).toBe(200);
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

  it("a round sent with readyAt is parked until released, and the till is told when the kitchen starts it by itself", async () => {
    const later = Date.now() + 3 * 3_600_000;
    const parked: OrderSent = {
      ...sampleOrderSent,
      eventId: uuid(40),
      orderId: uuid(41),
      label: "Table 9",
      at: Date.now() - 1000,
      readyAt: later,
      lines: [{ lineId: uuid(42), productId: ids.steak!, quantity: 1, note: null }],
    };
    expect(await send(parked)).toEqual([{ eventId: uuid(40), status: "recorded", reason: null }]);
    const open = JSON.stringify(await json(await both.call(`/orders/open?siteId=${ids.site}`, both.owner)));
    expect(open).not.toContain("Table 9");
    const waiting = JSON.stringify(await json(await both.call(`/orders/parked?siteId=${ids.site}`, both.owner)));
    expect(waiting).toContain("Table 9");
    const state = await json<KitchenState>(await hub("/kitchen"));
    const mine = state.orders.find((o) => o.orderId === uuid(41))!;
    expect(mine.parkedUntil).toBeGreaterThan(Date.now());
    expect(mine.parkedUntil).toBeLessThanOrEqual(later);
    expect(mine.lines.map((l) => l.state)).toEqual(["waiting"]);
    // A server starts it on the till: it is a normal order, and the state no longer says it waits. Asking twice changes nothing.
    const release: OrderReleased = { ...sampleOrderReleased, eventId: uuid(43), orderId: uuid(41), at: Date.now() };
    expect(await send(release)).toEqual([{ eventId: uuid(43), status: "recorded", reason: null }]);
    expect(await send(release)).toEqual([{ eventId: uuid(43), status: "duplicate", reason: null }]);
    expect(JSON.stringify(await json(await both.call(`/orders/open?siteId=${ids.site}`, both.owner)))).toContain("Table 9");
    const after = await json<KitchenState>(await hub("/kitchen"));
    expect(after.orders.find((o) => o.orderId === uuid(41))!.parkedUntil).toBeUndefined();
    expect(await send({ ...release, eventId: uuid(44), orderId: uuid(999) })).toEqual([
      { eventId: uuid(44), status: "refused", reason: "That order was never sent to this site's kitchen." },
    ]);
    // A round whose time had already passed (the till was offline) is made now, not refused.
    const late: OrderSent = {
      ...parked,
      eventId: uuid(45),
      orderId: uuid(46),
      label: "Table 10",
      readyAt: Date.now() - 600_000,
      lines: [{ lineId: uuid(47), productId: ids.steak!, quantity: 1, note: null }],
    };
    expect(await send(late)).toEqual([{ eventId: uuid(45), status: "recorded", reason: null }]);
    expect(JSON.stringify(await json(await both.call(`/orders/open?siteId=${ids.site}`, both.owner)))).toContain("Table 10");
  });

  it("an order the till puts on the wait time screen gets a number and the guest's first name, and one that does not stays off it", async () => {
    const on: OrderSent = {
      ...sampleOrderSent,
      eventId: uuid(60),
      orderId: uuid(61),
      label: "Counter 3",
      at: Date.now() - 1000,
      board: true,
      boardName: "Lotte Peeters",
      lines: [{ lineId: uuid(62), productId: ids.steak!, quantity: 1, note: null }],
    };
    const off: OrderSent = {
      ...on,
      eventId: uuid(63),
      orderId: uuid(64),
      label: "Table 12",
      board: undefined,
      boardName: undefined,
      lines: [{ lineId: uuid(65), productId: ids.steak!, quantity: 1, note: null }],
    };
    expect(await send(on)).toEqual([{ eventId: uuid(60), status: "recorded", reason: null }]);
    expect(await send(off)).toEqual([{ eventId: uuid(63), status: "recorded", reason: null }]);
    const listed = (
      await json<{ orders: { id: string; name: string | null; number: number | null }[] }>(
        await both.call(`/orders/board?siteId=${ids.site}`, both.owner),
      )
    ).orders;
    const mine = listed.find((o) => o.id === uuid(61))!;
    expect(mine).toMatchObject({ name: "Lotte" });
    expect(mine.number).toBeGreaterThan(0);
    expect(listed.map((o) => o.id)).not.toContain(uuid(64));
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

  it("keeps a cash count as a figure, once, and refuses one whose difference is wrong", async () => {
    const counted = { ...sampleCashCounted, eventId: uuid(80), countId: uuid(81), at: Date.now() - 400 };
    expect(await send(counted)).toEqual([{ eventId: uuid(80), status: "recorded", reason: null }]);
    expect(await send(counted)).toEqual([{ eventId: uuid(80), status: "duplicate", reason: null }]);
    const row = await both.db.kysely
      .selectFrom("events")
      .select(["type", "business_date", "payload"])
      .where("id", "=", uuid(80))
      .executeTakeFirst();
    expect(row).toMatchObject({ type: "till.cash_counted", business_date: "2026-12-15" });
    expect(JSON.parse(row!.payload)).toMatchObject({ countId: uuid(81), expectedCents: 24500, countedCents: 24000, differenceCents: -500 });
    const wrong = await send({ ...counted, eventId: uuid(82), differenceCents: 100 });
    expect(wrong[0]).toMatchObject({ status: "refused" });
  });

  it("makes a gift card, tells the till what is on it, takes a payment off it once and gives it back on a refund", async () => {
    expect((await both.call("/tills/gift-cards", both.cook, "POST", { amountCents: 5000 })).status).toBe(403);
    expect((await both.call("/tills/gift-cards", both.owner, "POST", { amountCents: 50 })).status).toBe(400);
    const made = await json<{ id: string; code: string; last4: string }>(
      await both.call("/tills/gift-cards", both.owner, "POST", { amountCents: 5000, siteId: ids.site, note: "Birthday" }),
    );
    expect(made.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    // The till writes the code any way a person typed it.
    const asked = await hub("/giftcards/check", "POST", { code: made.code.toLowerCase().replace(/-/g, " ") });
    expect(await json(asked)).toEqual({ last4: made.last4, balanceCents: 5000, expiresAt: null, usable: true, reason: null });
    expect((await hub("/giftcards/check", "POST", { code: "AAAA-BBBB-CCCC" })).status).toBe(404);
    expect((await hub("/giftcards/check", "POST", {})).status).toBe(400);

    const total = sampleSaleClosed.totalCents;
    const paid: SaleClosed = {
      ...sampleSaleClosed,
      eventId: uuid(90),
      saleId: uuid(91),
      at: Date.now() - 300,
      lines: sampleSaleClosed.lines.map((l, i) => ({ ...l, lineId: uuid(92 + i), orderLineId: null })),
      payments: [{ method: "voucher", amountCents: total, giftCard: made.code }],
    };
    expect((await send(paid))[0]).toMatchObject({ status: "recorded" });
    expect((await send(paid))[0]).toMatchObject({ status: "duplicate" });
    const left = await json<{ balanceCents: number }>(await hub("/giftcards/check", "POST", { code: made.code }));
    expect(left.balanceCents).toBe(5000 - total);
    // The record of the sale keeps only the end of the code.
    const row = await both.db.kysely.selectFrom("events").select("payload").where("id", "=", uuid(90)).executeTakeFirstOrThrow();
    expect(row.payload).not.toContain(made.code);
    expect(JSON.parse(row.payload).payments).toEqual([{ method: "voucher", amountCents: total, giftCard: made.last4 }]);

    const refund: SaleClosed = {
      ...paid,
      eventId: uuid(96),
      saleId: uuid(97),
      kind: "refund",
      refundOf: uuid(91),
      lines: paid.lines.map((l, i) => ({ ...l, lineId: uuid(98 + i) })),
    };
    expect((await send(refund))[0]).toMatchObject({ status: "recorded" });
    expect((await json<{ balanceCents: number }>(await hub("/giftcards/check", "POST", { code: made.code }))).balanceCents).toBe(5000);

    const listed = await json<{ cards: { last4: string; balanceCents: number; state: string }[] }>(
      await both.call("/tills/gift-cards", both.owner),
    );
    expect(listed.cards).toMatchObject([{ last4: made.last4, balanceCents: 5000, state: "usable" }]);
    expect(JSON.stringify(listed)).not.toContain(made.code);
    // Cancelling a card asks for the password again (a later test confirms it for the session, so the cancel itself is in the stock tests).
    expect((await both.call(`/tills/gift-cards/${made.id}/void`, both.owner, "POST", {})).status).not.toBe(200);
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

describe("staff, the clock and the kitchen", () => {
  const NUMBER = "85073003328";
  it("refuses a clock-in while the business does not use shift planning, since there is no timesheet to count it on", async () => {
    const punch: ClockPunch = { eventId: uuid(59), type: "clock.in", at: Date.now() - 1000, training: false, staffId: "someone" };
    expect(await send(punch)).toEqual([
      { eventId: uuid(59), status: "refused", reason: "Shift planning is switched off, so clocking in on the till is not counted." },
    ]);
    expect((await json(await both.call("/apps", both.owner, "PUT", { shifts: true }))).shifts).toBe(true);
  });

  it("sends names, and national numbers only once someone who may read them switched that on with the password", async () => {
    ids.ann = (await json<{ id: string }>(await both.call("/people", both.owner, "POST", { name: "Ann" }))).id;
    ids.bob = (await json<{ id: string }>(await both.call("/people", both.owner, "POST", { name: "Bob" }))).id;
    expect((await both.call(`/people/${ids.ann}/national-number`, both.owner, "PUT", { nationalNumber: NUMBER })).status).toBe(200);
    const sentLog = () =>
      both.db.kysely.selectFrom("security_events").select("detail").where("kind", "=", "till.national_numbers_sent").execute();

    const before = await json<TillStaff>(await hub("/staff"));
    expect(problems(tillStaffSchema, before)).toEqual([]);
    expect(before.staff.filter((p) => ["Ann", "Bob"].includes(p.name))).toEqual([
      { staffId: ids.ann, name: "Ann", nationalNumber: null, manager: false },
      { staffId: ids.bob, name: "Bob", nationalNumber: null, manager: false },
    ]);
    expect(await sentLog()).toEqual([]);

    // A manager changes devices but reads no national numbers; a cook does neither; the owner is asked for the password.
    const put = (who: string) => both.call(`/tills/${ids.hub}/national-numbers`, who, "PUT", { send: true });
    expect((await put(both.cook)).status).toBe(403);
    expect((await put(both.manager)).status).toBe(403);
    expect((await put(both.owner)).status).not.toBe(200);
    expect((await json<TillStaff>(await hub("/staff"))).staff.every((p) => p.nationalNumber === null)).toBe(true);
    expect((await both.call("/confirm-password", both.owner, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await put(both.owner)).status).toBe(200);
    expect((await json(await both.call("/tills", both.owner))).tills[0].nationalNumbers).toBe(true);

    const r = await hub("/staff");
    const after = (await r.json()) as TillStaff;
    expect(problems(tillStaffSchema, after)).toEqual([]);
    expect(after.staff.find((p) => p.staffId === ids.ann)!.nationalNumber).toBe(NUMBER);
    expect(after.staff.find((p) => p.staffId === ids.bob)!.nationalNumber).toBeNull();
    expect((await sentLog()).map((e) => JSON.parse(e.detail!))).toEqual([{ till: ids.hub, people: 1 }]);
    // Asked again with what it has, the hub is sent nothing, and nothing more is logged.
    expect((await hub("/staff", "GET", undefined, token, { "if-none-match": r.headers.get("etag")! })).status).toBe(304);
    expect((await sentLog()).length).toBe(1);
    // The number is nowhere else: not in the log, not in the list of tills.
    expect(JSON.stringify(await both.db.kysely.selectFrom("security_events").select("detail").execute())).not.toContain(NUMBER);
  });

  it("a clock-in on the till is the timesheet's clock-in: once, in order, and for people on the staff list", async () => {
    const base = Date.now();
    const punch = (n: number, type: ClockPunch["type"], minutesAgo: number, staffId = ids.ann!): ClockPunch => ({
      eventId: uuid(n),
      type,
      at: base - minutesAgo * 60_000,
      training: false,
      staffId,
    });
    expect(await send(punch(60, "clock.in", 120))).toEqual([{ eventId: uuid(60), status: "recorded", reason: null }]);
    expect(await send(punch(60, "clock.in", 120))).toEqual([{ eventId: uuid(60), status: "duplicate", reason: null }]);
    expect(await send(punch(61, "clock.in", 100))).toEqual([
      { eventId: uuid(61), status: "refused", reason: "You are already clocked in. Clock out first." },
    ]);
    expect(await send({ ...punch(62, "clock.out", 90), training: true })).toEqual([{ eventId: uuid(62), status: "ignored", reason: null }]);
    expect(await send(punch(63, "clock.out", 60), punch(64, "clock.in", 50, "nobody"))).toEqual([
      { eventId: uuid(63), status: "recorded", reason: null },
      { eventId: uuid(64), status: "refused", reason: "That person isn't in the staff list." },
    ]);
    const events = await both.db.kysely
      .selectFrom("events")
      .select(["id", "type", "site_id", "device_id", "payload", "at"])
      .where("id", "in", [uuid(60), uuid(61), uuid(62), uuid(63)])
      .orderBy("at")
      .execute();
    expect(events.map((e) => [e.id, e.type, e.site_id, e.device_id])).toEqual([
      [uuid(60), "clock.in", ids.site, ids.hub],
      [uuid(63), "clock.out", ids.site, ids.hub],
    ]);
    expect(JSON.parse(events[0]!.payload)).toMatchObject({ staffId: ids.ann, source: "till" });
    // An hour between the two, at the till's own moments.
    expect(Number(events[1]!.at) - Number(events[0]!.at)).toBe(3_600_000);
  });

  it("tells the till what is sold out and how far the kitchen is, without a price", async () => {
    const order: OrderSent = {
      ...sampleOrderSent,
      eventId: uuid(70),
      orderId: uuid(71),
      at: Date.now() - 30_000,
      lines: [
        { lineId: uuid(72), productId: ids.steak!, quantity: 1, note: null },
        { lineId: uuid(73), productId: ids.water!, quantity: 1, note: null },
      ],
    };
    expect((await send(order))[0]!.status).toBe("recorded");
    await withCompany(both.db, await companyOf(), async (s) => {
      await s.updateTable("kitchen_order_lines").set({ accepted_at: Date.now(), extra_minutes: 5 }).where("id", "=", uuid(72)).execute();
    });
    expect((await both.call(`/menu/${ids.water}/sold-out`, both.owner, "PUT", { soldOut: true })).status).toBe(200);
    const state = await json<KitchenState>(await hub("/kitchen"));
    expect(problems(kitchenStateSchema, state)).toEqual([]);
    expect(state.soldOut).toEqual([ids.water]);
    expect(state.orders.find((o) => o.orderId === uuid(71))).toEqual({
      orderId: uuid(71),
      closed: false,
      lines: [
        { lineId: uuid(72), state: "accepted", extraMinutes: 5 },
        { lineId: uuid(73), state: "waiting", extraMinutes: 0 },
      ],
    });
    // The order whose only dish was taken off earlier is closed, and still told.
    expect(state.orders.find((o) => o.orderId === uuid(2))).toEqual({
      orderId: uuid(2),
      closed: true,
      lines: [{ lineId: uuid(3), state: "removed", extraMinutes: 0 }],
    });
    expect(JSON.stringify(state)).not.toMatch(/price|cents/i);
    expect((await both.call(`/menu/${ids.water}/sold-out`, both.owner, "PUT", { soldOut: false })).status).toBe(200);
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
  it("asks for the password again, and the hub is then shut out with all it could read", async () => {
    expect((await both.call(`/tills/${ids.hub}`, both.cook, "DELETE")).status).toBe(403);
    // The manager has not typed a password again in this test file; the owner did, for the national numbers.
    expect((await both.call(`/tills/${ids.hub}`, both.manager, "DELETE")).status).not.toBe(200);
    expect((await both.call(`/tills/${ids.hub}`, both.owner, "DELETE")).status).toBe(200);
    expect((await both.call(`/tills/${ids.hub}`, both.owner, "DELETE")).status).toBe(404);
    expect((await hub("/site")).status).toBe(401);
    expect((await hub("/staff")).status).toBe(401);
    expect((await hub("/kitchen")).status).toBe(401);
    expect((await json(await both.call("/tills", both.owner))).tills).toEqual([]);
  });
});
