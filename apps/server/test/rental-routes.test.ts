import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { cleanUp, install, type Install } from "./shift-install.ts";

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
