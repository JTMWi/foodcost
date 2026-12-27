import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/* Rental phase 1 (ADR 0044): items, blocks, the availability check, over the routes of a RentOut install. */
let r: Install;
let site = "";
beforeAll(async () => {
  r = await install("rental", undefined, sealerFromKey(Buffer.alloc(32, 5).toString("base64")));
  site = ((await (await r.call("/sites", r.owner)).json()) as { id: string }[])[0]!.id;
}, 60_000);
afterAll(async () => {
  await r.db.close();
  cleanUp();
});

const DAY = 86_400_000;
const start = Date.UTC(2031, 5, 2, 8);

describe("rental items", () => {
  let id = "";
  it("saves an item with its rate card and reads it back", async () => {
    const made = await r.call("/rental/assets", r.owner, "POST", {
      siteId: site,
      name: "Breaker",
      kind: "quantity",
      quantity: 2,
      rates: [{ per: "day", priceCents: 4000 }],
    });
    expect(made.status).toBe(201);
    id = ((await made.json()) as { id: string }).id;
    const one = (await (await r.call(`/rental/assets/${id}`, r.owner)).json()) as { name: string; rates: { per: string }[] };
    expect(one.name).toBe("Breaker");
    expect(one.rates.map((x) => x.per)).toEqual(["day"]);
    expect(await (await r.call("/rental/overview", r.owner)).json()).toMatchObject({ assets: 1 });
  });

  it("says what is wrong in plain words", async () => {
    const res = await r.call("/rental/assets", r.owner, "POST", { siteId: site, name: "", kind: "single" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { field: string }).field).toBe("name");
  });

  it("takes units out for a period and shows it in the check and the calendar", async () => {
    const b = await r.call(`/rental/assets/${id}/blocks`, r.owner, "POST", { from: start, to: start + DAY, qty: 1, reason: "Service" });
    expect(b.status).toBe(201);
    const free = (await (await r.call(`/rental/availability?from=${start}&to=${start + 3_600_000}`, r.owner)).json()) as {
      assetId: string;
      free: number;
    }[];
    expect(free.find((x) => x.assetId === id)?.free).toBe(1);
    const cal = await r.call(`/rental/assets/${id}/calendar?from=2031-06-01&days=5`, r.owner);
    expect(cal.status).toBe(200);
    const blocks = (await (await r.call(`/rental/assets/${id}/blocks`, r.owner)).json()) as { id: string }[];
    expect((await r.call(`/rental/blocks/${blocks[0]!.id}`, r.owner, "DELETE")).status).toBe(200);
  });

  it("archives, restores and deletes", async () => {
    expect((await r.call(`/rental/assets/${id}/archive`, r.owner, "POST", {})).status).toBe(200);
    expect(((await (await r.call("/rental/assets", r.owner)).json()) as unknown[]).length).toBe(0);
    expect((await r.call(`/rental/assets/${id}/restore`, r.owner, "POST", {})).status).toBe(200);
    expect((await r.call(`/rental/assets/${id}`, r.owner, "DELETE")).status).toBe(200);
  });

  it("is closed to a role with no rental switch", async () => {
    expect((await r.call("/rental/assets", r.cook)).status).toBe(403);
    expect((await r.call("/rental/assets", r.cook, "POST", { siteId: site, name: "x", kind: "single" })).status).toBe(403);
  });
});

describe("rental customers and bookings", () => {
  let asset = "";
  let customer = "";
  let booking = "";
  const post = (path: string, who: string, body: unknown, method = "POST") => r.call(path, who, method, body);
  const json = async <T>(res: Response) => (await res.json()) as T;

  it("saves a customer whose details are sealed in the database", async () => {
    const a = await post("/rental/assets", r.owner, {
      siteId: site,
      name: "Table",
      kind: "quantity",
      quantity: 6,
      rates: [{ per: "day", priceCents: 800 }],
    });
    asset = (await json<{ id: string }>(a)).id;
    const made = await post("/rental/customers", r.owner, { kind: "person", name: "Ann", email: "ann@example.com" });
    expect(made.status).toBe(201);
    customer = (await json<{ id: string }>(made)).id;
    const row = await r.db.kysely
      .selectFrom("rental_customers")
      .select(["name", "email"])
      .where("id", "=", customer)
      .executeTakeFirstOrThrow();
    expect(row.name).toBe("Ann");
    expect(row.email).not.toContain("ann@example.com");
    expect(await json(await r.call(`/rental/customers/${customer}`, r.owner))).toMatchObject({ name: "Ann", email: "ann@example.com" });
    // The list holds names only.
    expect(JSON.stringify(await json(await r.call("/rental/customers", r.owner)))).not.toContain("ann@example.com");
  });

  it("takes a booking, prices it and says what is wrong in plain words", async () => {
    const made = await post("/rental/bookings", r.owner, {
      customerId: customer,
      siteId: site,
      from: start,
      to: start + DAY,
      lines: [{ assetId: asset, qty: 4 }],
    });
    expect(made.status).toBe(201);
    booking = (await json<{ id: string }>(made)).id;
    expect(await json(await r.call(`/rental/bookings/${booking}`, r.owner))).toMatchObject({ status: "request", totalCents: 3200 });
    const full = await post("/rental/bookings", r.owner, {
      customerId: customer,
      siteId: site,
      from: start,
      to: start + DAY,
      lines: [{ assetId: asset, qty: 3 }],
    });
    expect(full.status).toBe(400);
    expect((await json<{ error: string; field: string }>(full)).field).toBe("lines");
    expect(await json(await r.call("/rental/overview", r.owner))).toMatchObject({ bookings: 1 });
  });

  it("confirms, cancels and removes", async () => {
    expect((await post(`/rental/bookings/${booking}/status`, r.owner, { status: "confirmed" })).status).toBe(200);
    expect((await r.call(`/rental/bookings/${booking}`, r.owner, "DELETE")).status).toBe(400);
    expect((await post(`/rental/bookings/${booking}/status`, r.owner, { status: "cancelled" })).status).toBe(200);
    expect((await r.call(`/rental/bookings/${booking}`, r.owner, "DELETE")).status).toBe(200);
  });

  it("is closed to a role with no rental switch", async () => {
    expect((await r.call("/rental/bookings", r.cook)).status).toBe(403);
    expect((await r.call("/rental/customers", r.cook)).status).toBe(403);
    expect((await r.call(`/rental/customers/${customer}`, r.cook)).status).toBe(403);
  });
});

describe("rental deposit, hand-over and damage", () => {
  let asset = "";
  let booking = "";
  const post = (path: string, who: string, body: unknown, method = "POST") => r.call(path, who, method, body);
  const json = async <T>(res: Response) => (await res.json()) as T;
  const from = Date.UTC(2031, 8, 1, 8);

  it("takes a deposit, hands out with a signature and takes back", async () => {
    asset = (
      await json<{ id: string }>(
        await post("/rental/assets", r.owner, {
          siteId: site,
          name: "Saw",
          kind: "single",
          quantity: 1,
          rates: [{ per: "day", priceCents: 2500 }],
        }),
      )
    ).id;
    const customer = (await json<{ id: string }>(await post("/rental/customers", r.owner, { name: "Bo" }))).id;
    booking = (
      await json<{ id: string }>(
        await post("/rental/bookings", r.owner, {
          customerId: customer,
          siteId: site,
          from,
          to: from + DAY,
          lines: [{ assetId: asset, qty: 1 }],
        }),
      )
    ).id;
    expect((await post(`/rental/bookings/${booking}/deposit`, r.owner, { cents: 5000 }, "PUT")).status).toBe(200);
    expect((await post(`/rental/bookings/${booking}/deposit/take`, r.owner, {})).status).toBe(200);
    expect(await json(await r.call(`/rental/bookings/${booking}/deposit`, r.owner))).toMatchObject({ cents: 5000, state: "held" });
    const early = await post(`/rental/bookings/${booking}/hand-out`, r.owner, { signedName: "Bo", lines: [] });
    expect(early.status).toBe(400);
    await post(`/rental/bookings/${booking}/status`, r.owner, { status: "confirmed" });
    const h = await json<{ out: { lineId: string; checks: { id: string }[] }[] }>(
      await r.call(`/rental/bookings/${booking}/handover`, r.owner),
    );
    const line = h.out[0]!;
    const lines = [{ lineId: line.lineId, ok: line.checks.map((c) => c.id) }];
    expect((await post(`/rental/bookings/${booking}/hand-out`, r.owner, { signedName: "Bo", lines })).status).toBe(200);
    expect(await json(await r.call(`/rental/bookings/${booking}`, r.owner))).toMatchObject({ status: "out" });
    expect((await post(`/rental/bookings/${booking}/take-back`, r.owner, { signedName: "Bo", lines })).status).toBe(200);
    expect((await post(`/rental/bookings/${booking}/close`, r.owner, {})).status).toBe(400);
    expect((await post(`/rental/bookings/${booking}/deposit/settle`, r.owner, { keptCents: 0 })).status).toBe(200);
    expect((await post(`/rental/bookings/${booking}/close`, r.owner, {})).status).toBe(200);
  });

  it("keeps a picture by its bytes and serves it back", async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2]);
    const up = await r.app.request(`${BASE}/api/kitchen/rental/bookings/${booking}/files?phase=back`, {
      method: "POST",
      headers: { cookie: r.owner, origin: BASE, "content-length": String(png.length) },
      body: png,
    });
    expect(up.status).toBe(201);
    const id = (await json<{ id: string }>(up)).id;
    const got = await r.call(`/rental/files/${id}`, r.owner);
    expect(got.headers.get("content-type")).toBe("image/png");
    const bad = await post(`/rental/damage`, r.owner, { assetId: asset, description: "" });
    expect(bad.status).toBe(400);
  });

  it("notes damage, holds the item back and frees it when fixed", async () => {
    const made = await post("/rental/damage", r.owner, {
      assetId: asset,
      bookingId: booking,
      description: "Bent blade",
      costCents: 900,
      hold: true,
    });
    expect(made.status).toBe(201);
    const id = (await json<{ id: string }>(made)).id;
    expect(await json(await r.call("/rental/overview", r.owner))).toMatchObject({ damageOpen: 1 });
    const list = await json<{ held: boolean; costCents?: number }[]>(await r.call("/rental/damage?open=1", r.owner));
    expect(list[0]).toMatchObject({ held: true, costCents: 900 });
    expect((await post(`/rental/damage/${id}/fixed`, r.owner, {})).status).toBe(200);
    expect(await json(await r.call("/rental/overview", r.owner))).toMatchObject({ damageOpen: 0 });
  });

  it("keeps a checklist per category", async () => {
    expect((await post("/rental/checklists", r.owner, { category: "Tools", items: ["Blade is straight"] }, "PUT")).status).toBe(200);
    expect(await json(await r.call("/rental/checklists?category=Tools", r.owner))).toMatchObject({ isDefault: false });
    expect((await r.call("/rental/damage", r.cook)).status).toBe(403);
  });
});

describe("rental invoice", () => {
  const post = (path: string, who: string, body: unknown, method = "POST") => r.call(path, who, method, body);
  const json = async <T = Record<string, any>>(res: Response) => (await res.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
  let booking = "";

  it("makes one invoice from a confirmed booking, once, without the deposit", async () => {
    const a = await json<{ id: string }>(
      await post("/rental/assets", r.owner, {
        siteId: site,
        name: "Drill",
        kind: "quantity",
        quantity: 2,
        rates: [{ per: "day", priceCents: 1000 }],
      }),
    );
    const c = await json<{ id: string }>(await post("/rental/customers", r.owner, { kind: "person", name: "Bo", email: "bo@example.com" }));
    const from = Date.UTC(2032, 2, 1, 8);
    const made = await post("/rental/bookings", r.owner, {
      customerId: c.id,
      siteId: site,
      from,
      to: from + DAY,
      deliveryFeeCents: 500,
      lines: [{ assetId: a.id, qty: 2 }],
    });
    expect(made.status).toBe(201);
    booking = (await json<{ id: string }>(made)).id;
    await post(`/rental/bookings/${booking}/deposit`, r.owner, { cents: 5000 }, "PUT");

    // Accounting is off: the preview says so and the button explains.
    expect(await json(await r.call(`/rental/bookings/${booking}/invoice`, r.owner))).toMatchObject({ accountingOn: false, may: false });
    expect((await post(`/rental/bookings/${booking}/invoice`, r.owner, {})).status).toBe(400);
    expect((await r.call("/apps", r.owner, "PUT", { accounting: true })).status).toBe(200);
    expect((await r.call("/books/setup", r.owner, "POST", { start: "2032-01-01" })).status).toBe(201);

    const preview = await json(await r.call(`/rental/bookings/${booking}/invoice`, r.owner));
    expect(preview).toMatchObject({ billable: false, netCents: 2500, vatCents: 525, totalCents: 3025, depositCents: 5000, made: null });
    // A request is not invoiced.
    const early = await post(`/rental/bookings/${booking}/invoice`, r.owner, { date: "2032-03-02" });
    expect(early.status).toBe(400);

    await post(`/rental/bookings/${booking}/status`, r.owner, { status: "confirmed" });
    const done = await post(`/rental/bookings/${booking}/invoice`, r.owner, { date: "2032-03-02", vatPercent: 21 });
    expect(done.status).toBe(200);
    expect(await json(done)).toMatchObject({ totalCents: 3025 });
    const after = await json(await r.call(`/rental/bookings/${booking}/invoice`, r.owner));
    expect(after.made).toMatchObject({ totalCents: 3025 });
    expect((await post(`/rental/bookings/${booking}/invoice`, r.owner, { date: "2032-03-02" })).status).toBe(400);
  });

  it("refuses a wrong rate and a role without rental write", async () => {
    expect((await post(`/rental/bookings/${booking}/invoice`, r.owner, { vatPercent: 7 })).status).toBe(400);
    expect((await r.call(`/rental/bookings/${booking}/invoice`, r.cook)).status).toBe(403);
  });
});

describe("rental reports", () => {
  it("answers counts to a reader and money to whoever sees money, and downloads a CSV", async () => {
    const from = Date.UTC(2032, 2, 1);
    const to = from + 7 * DAY;
    const res = await r.call(`/rental/reports?from=${from}&to=${to}`, r.owner);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { assets: { name: string; revenueCents?: number }[]; deposits: { count: number } };
    expect(body.assets.length).toBeGreaterThan(0);
    expect(body.assets[0]).toHaveProperty("revenueCents");
    const csv = await r.call(`/rental/reports?from=${from}&to=${to}&format=csv`, r.owner);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect((await csv.text()).startsWith("Item;Category;")).toBe(true);
    expect((await r.call(`/rental/reports?from=${to}&to=${from}`, r.owner)).status).toBe(400);
    expect((await r.call(`/rental/reports?from=${from}&to=${to}`, r.cook)).status).toBe(403);
  });
});
