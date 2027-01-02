import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  eventSchemas,
  fits,
  giftCardBalanceSchema,
  hookAnswerSchema,
  hookAskSchema,
  sampleHookAnswer,
  sampleHookAsk,
  unavailableAnswer,
  timedPriceAt,
  sampleGiftCardBalance,
  kitchenStateSchema,
  menuVersionFaults,
  menuVersionSchema,
  orderSentSchema,
  problems,
  saleClosedSchema,
  saleFaults,
  sampleClockIn,
  sampleEventBatch,
  sampleTicketLive,
  ticketLiveFaults,
  sampleKitchenState,
  sampleMenuVersion,
  sampleOrderSent,
  sampleSaleClosed,
  sampleCashCounted,
  cashCountFaults,
  sampleTillSettings,
  sampleTillStaff,
  simulateService,
  tillClient,
  tillSettingsSchema,
  tillStaffSchema,
  type MenuVersion,
  type Schema,
  regionFaults,
  TILL_REGION_MIN,
} from "../src/index.ts";

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("the checker", () => {
  const schema: Schema = {
    type: "object",
    additionalProperties: false,
    required: ["n", "tags"],
    properties: {
      n: { type: "integer", minimum: 1, maximum: 3 },
      tags: { type: "array", minItems: 1, items: { type: "string", pattern: "^[a-z]+$", maxLength: 4 } },
      note: { type: ["string", "null"] },
      kind: { type: "string", enum: ["a", "b"] },
    },
  };
  it("says what is wrong with a cash count the schema can't", () => {
    expect(cashCountFaults({ ...sampleCashCounted, differenceCents: 100 })).toEqual([
      "The difference is not what was counted minus what was expected",
    ]);
    expect(cashCountFaults({ ...sampleCashCounted, leftInDrawerCents: 30_000 })).toEqual(["More is left in the drawer than was counted"]);
  });

  it("accepts what fits", () => {
    expect(problems(schema, { n: 2, tags: ["ab"], note: null, kind: "a" })).toEqual([]);
    expect(fits(schema, { n: 1, tags: ["x"] })).toBe(true);
  });
  it("says what is wrong and where", () => {
    expect(problems(schema, { n: 4, tags: ["ok", "Bad", "toolong"], extra: 1, kind: "c" })).toEqual([
      { path: "n", message: "must be at most 3" },
      { path: "tags[1]", message: "must match ^[a-z]+$" },
      { path: "tags[2]", message: "must have at most 4 characters" },
      { path: "extra", message: "is not part of the contract" },
      { path: "kind", message: "must be one of a, b" },
    ]);
    expect(problems(schema, { n: 1.5, tags: [] })).toEqual([
      { path: "n", message: "must be integer, not number" },
      { path: "tags", message: "must have at least 1" },
    ]);
    expect(problems(schema, { tags: "x" })).toEqual([
      { path: "n", message: "is missing" },
      { path: "tags", message: "must be array, not string" },
    ]);
    expect(problems(schema, null)).toEqual([{ path: "", message: "must be object, not null" }]);
    expect(problems({ type: "number" }, 3)).toEqual([]);
  });
});

describe("menu version", () => {
  it("the sample fits its schema, is written in this version and points only at itself", () => {
    expect(problems(menuVersionSchema, sampleMenuVersion)).toEqual([]);
    expect(sampleMenuVersion.contract).toBe(CONTRACT_VERSION);
    expect(menuVersionFaults(sampleMenuVersion)).toEqual([]);
    // It survives being sent: nothing in it is lost as JSON.
    expect(copy(sampleMenuVersion)).toEqual(sampleMenuVersion);
  });

  it("refuses a field nobody named, at every level", () => {
    const top = { ...copy(sampleMenuVersion), costCents: 1 };
    expect(problems(menuVersionSchema, top)).toEqual([{ path: "costCents", message: "is not part of the contract" }]);
    const deep = copy(sampleMenuVersion) as MenuVersion & { products: { prices: { marginCents?: number }[] }[] };
    deep.products[0]!.prices[0]!.marginCents = 5;
    expect(problems(menuVersionSchema, deep)).toEqual([
      { path: "products[0].prices[0].marginCents", message: "is not part of the contract" },
    ]);
  });

  it("refuses a missing field, a price in fractions of a cent and an unknown VAT code", () => {
    const v = copy(sampleMenuVersion) as unknown as { products: Record<string, unknown>[] };
    delete v.products[0]!.code;
    (v.products[1]!.prices as { priceCents: number; vatCode: string }[])[0]!.priceCents = 4.5;
    (v.products[2]!.prices as { priceCents: number; vatCode: string }[])[0]!.vatCode = "E";
    expect(problems(menuVersionSchema, v).map((p) => p.path)).toEqual([
      "products[0].code",
      "products[1].prices[0].priceCents",
      "products[2].prices[0].vatCode",
    ]);
  });

  it("finds what a schema can't: doubles and ids that point nowhere", () => {
    const v = copy(sampleMenuVersion);
    v.products[1]!.code = v.products[0]!.code;
    v.products[1]!.menuGroupId = "gone";
    v.products[0]!.course = "cheese";
    v.products[0]!.stationId = "pass";
    v.products[0]!.prices.push({ channel: "dine_in", priceCents: 1, vatCode: "B" });
    expect(menuVersionFaults(v)).toEqual([
      'Product code "10006" is in the version twice',
      "Product 10006 names a course that is not in the version",
      "Product 10006 names a station that is not in the version",
      'Product 10006: the price for "dine_in" is in the version twice',
      "Product 10006 names a menu group that is not in the version",
    ]);
  });
});

describe("till settings and events", () => {
  it("every sample fits its schema", () => {
    expect(problems(tillSettingsSchema, sampleTillSettings)).toEqual([]);
    expect(sampleTillSettings.contract).toBe(CONTRACT_VERSION);
    for (const e of sampleEventBatch.events) expect(problems(eventSchemas[e.type], e), e.type).toEqual([]);
    expect([...new Set(sampleEventBatch.events.map((e) => e.type))].sort()).toEqual(Object.keys(eventSchemas).sort());
    expect(saleFaults(sampleSaleClosed)).toEqual([]);
    expect(cashCountFaults(sampleCashCounted)).toEqual([]);
    expect(problems(tillStaffSchema, sampleTillStaff)).toEqual([]);
    expect(problems(kitchenStateSchema, sampleKitchenState)).toEqual([]);
  });

  it("the establishment unit number is ten digits or null, and an older server may leave it out", () => {
    const settings = copy(sampleTillSettings);
    for (const ok of ["2000000042", null]) expect(problems(tillSettingsSchema, { ...settings, establishmentNumber: ok })).toEqual([]);
    for (const bad of ["2.000.000.042", "200000004", "20000000420", 2000000042])
      expect(problems(tillSettingsSchema, { ...settings, establishmentNumber: bad }), String(bad)).not.toEqual([]);
    const { establishmentNumber: _left, ...older } = settings;
    expect(problems(tillSettingsSchema, older)).toEqual([]);
  });

  it("a national number is 11 digits or null, and a kitchen line has a state the contract names", () => {
    const staff = copy(sampleTillStaff);
    staff.staff[0]!.nationalNumber = "85.07.30-033.28";
    expect(problems(tillStaffSchema, staff).map((p) => p.path)).toEqual(["staff[0].nationalNumber"]);
    const state = copy(sampleKitchenState) as unknown as { orders: { lines: { state: string }[] }[] };
    state.orders[0]!.lines[0]!.state = "burnt";
    expect(problems(kitchenStateSchema, state).map((p) => p.path)).toEqual(["orders[0].lines[0].state"]);
    expect(problems(eventSchemas["clock.in"], { ...sampleClockIn, type: "clock.out" }).map((p) => p.path)).toEqual(["type"]);
  });

  it("an event of one type does not pass as another, and an order carries no price", () => {
    const [sent, sale] = [sampleOrderSent, sampleSaleClosed];
    expect(problems(eventSchemas["sale.closed"], sent).length).toBeGreaterThan(0);
    expect(problems(eventSchemas["order.sent"], sale).length).toBeGreaterThan(0);
    const priced = copy(sent) as unknown as { lines: Record<string, unknown>[] };
    priced.lines[0]!.priceCents = 2600;
    expect(problems(eventSchemas["order.sent"], priced)).toEqual([{ path: "lines[0].priceCents", message: "is not part of the contract" }]);
  });

  it("refuses an id that is not a UUID and a nullable field of the wrong kind", () => {
    const bad = { ...copy(sampleSaleClosed), eventId: "42", refundOf: 7, receiptLanguage: undefined };
    expect(problems(eventSchemas["sale.closed"], bad).map((p) => p.path)).toEqual(["eventId", "refundOf"]);
    expect(problems(tillSettingsSchema, { ...sampleTillSettings, receiptLanguage: "en" })).toEqual([
      { path: "receiptLanguage", message: "must be one of nl, fr, de, " },
    ]);
  });

  it("finds a sale whose lines do not add up, or a refund that names no sale", () => {
    expect(saleFaults({ ...sampleSaleClosed, totalCents: 3400 })).toEqual(["The lines do not add up to the total"]);
    expect(saleFaults({ ...sampleSaleClosed, kind: "refund" })).toEqual(["A refund names the sale it gives back, and a sale names none"]);
  });
});

describe("the pretend service", () => {
  let n = 0;
  const newId = () => `5e000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const steps = (...values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length]!;
  };
  const opts = { at: 1_765_800_000_000, businessDate: "2026-12-15", newId };

  it("makes an order and a sale that fit the contract, and the sale adds up", () => {
    for (const random of [steps(0), steps(0.99), steps(0.1, 0.7, 0.4, 0.9)]) {
      const made = simulateService(sampleMenuVersion, { ...opts, random })!;
      expect(problems(saleClosedSchema, made.sale)).toEqual([]);
      expect(saleFaults(made.sale)).toEqual([]);
      if (made.order) expect(problems(orderSentSchema, made.order)).toEqual([]);
      // Every dish sent to the kitchen is named by its sale line, so it is taken from stock once.
      const sent = (made.order?.lines ?? []).map((l) => l.lineId).sort();
      expect(made.sale.lines.flatMap((l) => (l.orderLineId ? [l.orderLineId] : [])).sort()).toEqual(sent);
      for (const l of made.sale.lines) {
        const p = sampleMenuVersion.products.find((x) => x.id === l.productId)!;
        expect(l.totalCents).toBe(l.quantity * p.prices.find((x) => x.channel === "dine_in")!.priceCents);
        expect(p.openPrice).toBe(false);
      }
    }
  });

  it("marks training when asked, and says null for a menu with nothing to sell on the channel", () => {
    const made = simulateService(sampleMenuVersion, { ...opts, random: steps(0.5), training: true })!;
    expect(made.sale.training).toBe(true);
    expect(made.order?.training ?? true).toBe(true);
    expect(simulateService({ ...sampleMenuVersion, products: [] }, { ...opts, random: steps(0.5) })).toBeNull();
  });
});

describe("the till client", () => {
  it("sends the token as a Bearer token, the body with its length in bytes, and reads a missing menu as null", async () => {
    const calls: { url: string; init: { method?: string; headers?: Record<string, string>; body?: string } }[] = [];
    const client = tillClient("https://foodcost.test/", async (url, init = {}) => {
      calls.push({ url, init });
      if (url.endsWith("/menu/7")) return new Response("{}", { status: 404 });
      if (url.endsWith("/site"))
        return new Response(JSON.stringify({ error: "This till is not enrolled, or was removed." }), { status: 401 });
      return new Response(JSON.stringify({ results: [] }));
    });
    expect(await client.menu("t", 7)).toBeNull();
    await expect(client.site("t")).rejects.toMatchObject({ status: 401, message: "This till is not enrolled, or was removed." });
    await client.send("fcd_x", [{ ...sampleOrderSent, label: "Café" }]);
    const sent = calls.at(-1)!;
    expect(sent.url).toBe("https://foodcost.test/api/till/v1/events");
    expect(sent.init.headers).toMatchObject({ authorization: "Bearer fcd_x", "content-type": "application/json" });
    expect(Number(sent.init.headers!["content-length"])).toBe(sent.init.body!.length + 1);
  });
});

describe("gift cards (0.8.0)", () => {
  it("a balance fits its schema and refuses a field nobody named", () => {
    expect(problems(giftCardBalanceSchema, sampleGiftCardBalance)).toEqual([]);
    expect(fits(giftCardBalanceSchema, { ...sampleGiftCardBalance, code: "SECRET" })).toBe(false);
  });

  it("a voucher payment may name its card, and the code is sent in the body, never the address", async () => {
    const sale = {
      ...sampleSaleClosed,
      payments: [{ method: "voucher" as const, amountCents: sampleSaleClosed.totalCents, giftCard: "ABCD-EFGH-JKLM" }],
    };
    expect(problems(saleClosedSchema, sale)).toEqual([]);
    expect(fits(saleClosedSchema, { ...sale, payments: [{ ...sale.payments[0], giftCard: "x" }] })).toBe(false);
    const calls: { url: string; body?: string }[] = [];
    const client = tillClient("https://foodcost.test", async (url, init = {}) => {
      calls.push({ url, ...(init.body === undefined ? {} : { body: init.body }) });
      return new Response(JSON.stringify(sampleGiftCardBalance));
    });
    expect(await client.giftCard("t", "ABCD-EFGH-JKLM")).toEqual(sampleGiftCardBalance);
    expect(calls[0]?.url).toBe("https://foodcost.test/api/till/v1/giftcards/check");
    expect(calls[0]?.body).toContain("ABCD-EFGH-JKLM");
  });
});

describe("timed prices (0.9.0)", () => {
  const water = sampleMenuVersion.products.find((p) => p.code === "20001")!;
  // 2026-12-18 is a Friday: Brussels is one hour ahead of UTC, so 16:30 UTC is 17:30 there.
  const at = (iso: string) => Date.parse(iso);
  it("holds from the first minute up to, not including, the last, on its days, in its channel and on the site's clock", () => {
    expect(menuVersionFaults(sampleMenuVersion)).toEqual([]);
    expect(timedPriceAt(water, "dine_in", at("2026-12-18T16:30:00Z"), "Europe/Brussels")).toMatchObject({ id: "happy", priceCents: 300 });
    expect(timedPriceAt(water, "dine_in", at("2026-12-18T15:59:00Z"), "Europe/Brussels")).toBeNull(); // 16:59
    expect(timedPriceAt(water, "dine_in", at("2026-12-18T16:00:00Z"), "Europe/Brussels")).not.toBeNull(); // 17:00
    expect(timedPriceAt(water, "dine_in", at("2026-12-18T17:59:00Z"), "Europe/Brussels")).not.toBeNull(); // 18:59
    expect(timedPriceAt(water, "dine_in", at("2026-12-18T18:00:00Z"), "Europe/Brussels")).toBeNull(); // 19:00
    expect(timedPriceAt(water, "dine_in", at("2026-12-17T16:30:00Z"), "Europe/Brussels")).toBeNull(); // Thursday
    expect(timedPriceAt(water, "takeaway", at("2026-12-18T16:30:00Z"), "Europe/Brussels")).toBeNull();
    // Summer time moves the same wall clock: 17:30 in July is 15:30 UTC.
    expect(timedPriceAt(water, "dine_in", at("2026-07-17T15:30:00Z"), "Europe/Brussels")).not.toBeNull();
    expect(timedPriceAt(water, "dine_in", at("2026-07-17T16:30:00Z"), "Europe/Brussels")).not.toBeNull(); // 18:30 summer time
    expect(timedPriceAt(water, "dine_in", at("2026-07-17T17:30:00Z"), "Europe/Brussels")).toBeNull(); // 19:30
  });

  it("is schema-checked, and a version is refused when a timed price has no usual price, the wrong VAT, no time, or overlaps another", () => {
    const withTimed = (timedPrices: NonNullable<typeof water.timedPrices>, open = false) => ({
      ...sampleMenuVersion,
      products: sampleMenuVersion.products.map((p) => (p.code === "20001" ? { ...p, openPrice: open, timedPrices } : p)),
    });
    const happy = water.timedPrices![0]!;
    expect(problems(menuVersionSchema, withTimed([happy]))).toEqual([]);
    expect(fits(menuVersionSchema, withTimed([{ ...happy, days: [8] }]))).toBe(false);
    expect(fits(menuVersionSchema, withTimed([{ ...happy, fromMinute: 1500 }]))).toBe(false);
    expect(menuVersionFaults(withTimed([{ ...happy, channel: "delivery" }]))).toEqual([
      'Product 20001: the timed price "Happy hour" is for a channel the product has no price for',
    ]);
    expect(menuVersionFaults(withTimed([{ ...happy, vatCode: "B" }]))).toEqual([
      'Product 20001: the timed price "Happy hour" has another VAT code than the usual price',
    ]);
    expect(menuVersionFaults(withTimed([{ ...happy, untilMinute: 1020 }]))).toEqual([
      'Product 20001: the timed price "Happy hour" ends before it starts',
    ]);
    expect(menuVersionFaults(withTimed([happy, { ...happy, id: "late", label: "Late", fromMinute: 1100, untilMinute: 1200 }]))).toEqual([
      'Product 20001: the timed prices "Happy hour" and "Late" hold at the same time',
    ]);
    expect(menuVersionFaults(withTimed([happy, { ...happy, id: "other", label: "Weekday", days: [1, 2] }]))).toEqual([]);
    expect(menuVersionFaults(withTimed([happy], true))).toEqual(["Product 20001 has a typed price, so it can have no timed price"]);
  });
});

describe("the package stands alone", () => {
  const root = join(import.meta.dirname, "..");
  it("imports nothing but its own files, so a till under another licence can use it (ADR 0011)", () => {
    const files = readdirSync(join(root, "src")).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const from = [...readFileSync(join(root, "src", f), "utf8").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]!);
      expect(
        from.filter((x) => !x.startsWith("./")),
        f,
      ).toEqual([]);
    }
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { license: string; version: string; dependencies?: object };
    expect(pkg.license).toBe("MIT");
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.version).toBe(CONTRACT_VERSION);
    expect(readFileSync(join(root, "LICENSE"), "utf8")).toContain("MIT License");
  });

  it("its schemas use only what the checker knows", () => {
    const known = new Set([
      "$id",
      "title",
      "description",
      "type",
      "enum",
      "const",
      "properties",
      "required",
      "additionalProperties",
      "items",
      "minimum",
      "maximum",
      "minLength",
      "maxLength",
      "pattern",
      "minItems",
      "maxItems",
    ]);
    const look = (s: Schema, path: string) => {
      for (const key of Object.keys(s)) expect(known.has(key), `${path}.${key}`).toBe(true);
      // Every object says no to fields it does not name.
      if (s.type === "object") expect(s.additionalProperties, path).toBe(false);
      for (const [name, sub] of Object.entries(s.properties ?? {})) look(sub, `${path}.${name}`);
      if (s.items) look(s.items, `${path}[]`);
    };
    look(menuVersionSchema, "MenuVersion");
    look(tillSettingsSchema, "TillSettings");
    look(hookAskSchema, "HookAsk");
    look(hookAnswerSchema, "HookAnswer");
    for (const [type, schema] of Object.entries(eventSchemas)) look(schema, type);
  });
});

describe("a till that is not a registered cash register (0.10.0)", () => {
  it("says so in the site's settings, and an older server's answer still fits", () => {
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, registered: false })).toBe(true);
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, registered: true })).toBe(true);
    expect(fits(tillSettingsSchema, sampleTillSettings)).toBe(true);
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, registered: "no" })).toBe(false);
  });
  it("asks for its code with the kind of till it is, and with nothing as before", async () => {
    const bodies: (string | undefined)[] = [];
    const fetcher = async (_url: string, init?: { body?: string }) => {
      bodies.push(init?.body);
      return new Response(JSON.stringify({ code: "ABC123", secret: "s", contract: CONTRACT_VERSION }), { status: 200 });
    };
    await tillClient("https://foodcost.example", fetcher).pair();
    await tillClient("https://foodcost.example", fetcher).pair({ registered: false });
    expect(bodies[0]).toBeUndefined();
    expect(JSON.parse(bodies[1] ?? "{}")).toEqual({ registered: false });
  });
  it("says which contract it reads on every ask, and accepts the layout presets of 0.12.0", async () => {
    const seen: (string | undefined)[] = [];
    const fetcher = async (_url: string, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers?.["x-till-contract"]);
      return new Response(JSON.stringify({ code: "ABC123", secret: "s", contract: CONTRACT_VERSION }), { status: 200 });
    };
    await tillClient("https://foodcost.example", fetcher).pair();
    expect(seen).toEqual([CONTRACT_VERSION]);
    for (const preset of ["compact", "list", "wide_ticket"])
      expect(fits(tillSettingsSchema, { ...sampleTillSettings, layout: { preset, tabs: ["order", "tables", "tickets"] } })).toBe(true);
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, layout: { preset: "wild", tabs: ["order", "tables", "tickets"] } })).toBe(
      false,
    );
  });
});

describe("ask hooks (0.13.0)", () => {
  it("the samples fit, and a field nobody named is refused", () => {
    expect(problems(hookAskSchema, sampleHookAsk)).toEqual([]);
    expect(problems(hookAnswerSchema, sampleHookAnswer)).toEqual([]);
    expect(problems(hookAnswerSchema, unavailableAnswer("h"))).toEqual([]);
    expect(fits(hookAskSchema, { ...sampleHookAsk, customerName: "Noor" })).toBe(false);
    expect(fits(hookAnswerSchema, { ...sampleHookAnswer, price: 1 })).toBe(false);
  });

  it("a discount is a whole percentage from 1 to 100", () => {
    for (const percent of [0, 101, 12.5])
      expect(fits(hookAnswerSchema, { ...sampleHookAnswer, discounts: [{ code: "P1", percent }] })).toBe(false);
    expect(fits(hookAnswerSchema, { ...sampleHookAnswer, discounts: [{ code: "P1", percent: 100 }] })).toBe(true);
  });

  it("the site's settings may list hooks, and an older server's answer without them still fits", () => {
    expect(problems(tillSettingsSchema, sampleTillSettings)).toEqual([]);
    const { hooks: _hooks, ...older } = sampleTillSettings;
    expect(problems(tillSettingsSchema, older)).toEqual([]);
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, hooks: [{ id: "h", kind: "refund", label: "x", mustAnswer: false }] })).toBe(
      false,
    );
  });

  it("the client sends the ask in the body to /hooks/ask", async () => {
    const calls: { url: string; body?: string }[] = [];
    const client = tillClient("https://foodcost.test", async (url, init = {}) => {
      calls.push({ url, ...(init.body === undefined ? {} : { body: init.body }) });
      return new Response(JSON.stringify(sampleHookAnswer));
    });
    expect(await client.askHook("t", sampleHookAsk)).toEqual(sampleHookAnswer);
    expect(calls[0]?.url).toBe("https://foodcost.test/api/till/v1/hooks/ask");
    expect(JSON.parse(calls[0]!.body!)).toEqual(sampleHookAsk);
  });
});

describe("live events (0.14.0)", () => {
  it("a live word about an open ticket carries a product only when a line was added, and nothing else", () => {
    expect(problems(eventSchemas["ticket.live"], sampleTicketLive)).toEqual([]);
    expect(ticketLiveFaults(sampleTicketLive)).toEqual([]);
    const started = { ...sampleTicketLive, what: "started" as const, productId: null, quantity: null };
    expect(problems(eventSchemas["ticket.live"], started)).toEqual([]);
    expect(ticketLiveFaults(started)).toEqual([]);
    expect(ticketLiveFaults({ ...sampleTicketLive, productId: null })).toEqual(["A line added names its product and how many"]);
    expect(ticketLiveFaults({ ...started, quantity: 1 })).toEqual(["A sale started names no product"]);
    expect(fits(eventSchemas["ticket.live"], { ...sampleTicketLive, label: "Table 4" })).toBe(false);
    expect(fits(eventSchemas["ticket.live"], { ...sampleTicketLive, what: "paid" })).toBe(false);
  });
});

describe("the wait time screen in order.sent (0.16.0)", () => {
  it("an order may say it is on the wait time screen and for whom, and nothing else about it changes", () => {
    expect(problems(orderSentSchema, sampleOrderSent)).toEqual([]);
    expect(problems(orderSentSchema, { ...sampleOrderSent, board: true, boardName: "Lotte" })).toEqual([]);
    expect(problems(orderSentSchema, { ...sampleOrderSent, board: true, boardName: null })).toEqual([]);
    expect(fits(orderSentSchema, { ...sampleOrderSent, board: "yes" })).toBe(false);
    expect(fits(orderSentSchema, { ...sampleOrderSent, board: true, boardName: "x".repeat(41) })).toBe(false);
  });
});

describe("the order screen's regions (0.15.0)", () => {
  it("the settings may carry the regions per width, whole cells of a coarse grid, and nothing else", () => {
    expect(problems(tillSettingsSchema, sampleTillSettings)).toEqual([]);
    const { regions: _gone, ...layout } = sampleTillSettings.layout!;
    expect(problems(tillSettingsSchema, { ...sampleTillSettings, layout })).toEqual([]);
    const desk = sampleTillSettings.layout!.regions!.desk!;
    const withDesk = (patch: object) => ({ ...sampleTillSettings, layout: { ...layout, regions: { desk: { ...desk, ...patch } } } });
    expect(fits(tillSettingsSchema, withDesk({ pay: { ...desk.pay, col: 13 } }))).toBe(false);
    expect(fits(tillSettingsSchema, withDesk({ pay: { ...desk.pay, col: 1.5 } }))).toBe(false);
    expect(fits(tillSettingsSchema, withDesk({ drawer: desk.pay }))).toBe(false);
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, layout: { ...layout, regions: { tv: desk } } })).toBe(false);
    expect(fits(tillSettingsSchema, { ...sampleTillSettings, layout: { ...layout, regions: { desk: { products: desk.products } } } })).toBe(
      false,
    );
  });

  it("names what breaks the rules a till may count on: outside the grid, under the minimum, overlapping", () => {
    const desk = sampleTillSettings.layout!.regions!.desk!;
    expect(regionFaults("desk", desk)).toEqual([]);
    expect(regionFaults("desk", { ...desk, pay: { ...desk.pay, span: 1 } })).toEqual(["pay: under 2 by 1 cells"]);
    expect(regionFaults("desk", { ...desk, pay: { ...desk.pay, col: 12 } })).toEqual(["pay: not whole cells inside the grid of 12 by 6"]);
    expect(regionFaults("desk", { ...desk, pay: { ...desk.pay, row: 5 } })).toEqual(["ticket and pay overlap"]);
    expect(
      regionFaults("phone", {
        ticket: { col: 1, span: 1, row: 1, rows: 1 },
        products: { col: 1, span: 1, row: 2, rows: 4 },
        pay: { col: 1, span: 1, row: 6, rows: 1 },
      }),
    ).toEqual([]);
    expect(TILL_REGION_MIN.desk.ticket).toEqual({ span: 3, rows: 2 });
  });
});
