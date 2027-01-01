import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type z } from "zod";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, sealerFromKey, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { BODY, checkShape, shapeFor } from "../src/schemas.ts";

/*
 * No request body, however wrong, may end in a server error: a body of the wrong
 * shape is a 400 with a plain message. Every route that reads a JSON body has a
 * shape in schemas.ts, and every field named there is sent with values of every
 * wrong kind.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const KITCHEN = "/api/kitchen";
let db: Db;
let app: ReturnType<typeof createApp>;
let owner = "";
const ids: Record<string, string> = {};
const backupDir = mkdtempSync(join(tmpdir(), "fc-bodies-"));
const errors: unknown[] = [];

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const send = (method: string, path: string, raw: string) =>
  app.request(`${BASE}${KITCHEN}${path}`, {
    method,
    headers: { cookie: owner, origin: BASE, "content-type": "application/json", "content-length": String(Buffer.byteLength(raw)) },
    body: raw,
  });
const call = (method: string, path: string, body: unknown) => send(method, path, JSON.stringify(body));

/** Bodies that are right, so that one wrong field at a time reaches the code behind the shape. */
const good = (): Record<string, unknown> => ({
  "POST /ingredients/bulk": { items: [{ name: "Salt", pack: { priceCents: 100, qty: 1, unit: "kg" } }] },
  "POST /ingredients": { name: "Salt", pack: { priceCents: 100, qty: 1, unit: "kg" } },
  "PATCH /ingredients/:id": { name: "Flour T55", pack: { priceCents: 1300, qty: 25, unit: "kg" } },
  "POST /vendors": { name: "Mill" },
  "PATCH /vendors/:id": { name: "Mill & Sons" },
  "POST /recipes": { name: "Dough", servings: 4, lines: [{ ingredientId: ids.ingredient, qty: 500, unit: "g" }] },
  "PUT /recipes/:id": { name: "Bread", servings: 10, lines: [{ ingredientId: ids.ingredient, qty: 500, unit: "g" }] },
  "POST /menu": {
    name: "Toast",
    prices: [{ channel: "dine_in", priceCents: 500, vatPercent: 12 }],
    components: [{ recipeId: ids.recipe, qty: 1 }],
  },
  "PUT /menu/:id": {
    name: "Bread basket",
    prices: [{ channel: "dine_in", priceCents: 400, vatPercent: 12 }],
    components: [{ recipeId: ids.recipe, qty: 1 }],
  },
  "PUT /menu-settings": { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 } },
  "POST /stock/locations": { name: "Cellar" },
  "PATCH /stock/locations/:id": { name: "Dry store" },
  "PUT /stock/locations/:id/shelf-order": { itemIds: [] },
  "POST /stock/items": { ingredientId: ids.ingredient2, unit: "kg", locationIds: [ids.location] },
  "PATCH /stock/items/:id": { minQty: 5 },
  "POST /stocktakes": { note: "Monday" },
  "POST /api-tokens": { name: "Sheet", scope: "read" },
  "PUT /stock/waste-reasons": { reasons: ["Spoiled", "Dropped"] },
  "POST /import/preview": { urls: [] },
  "PUT /barcodes/services": { services: [] },
  "PUT /barcodes/scale-labels": { enabled: true, valueDigits: 5 },
  "PUT /nutrition/settings": { usda: { enabled: false }, off: { enabled: true } },
  "PUT /invoices/settings": { ocr: false },
  "PUT /import/settings": { mealie: { url: null, token: null } },
  "POST /backups/restore": { id: randomUUID(), mode: "merge" },
  "PUT /stock/count": { itemId: ids.item, locationId: ids.location, qty: 3 },
  "POST /stock/counts": { counts: [{ itemId: ids.item, locationId: ids.location, qty: 3 }] },
  "POST /stock/used": { kind: "made", recipeId: ids.recipe, qty: 1 },
  "POST /stock/moved": { itemId: ids.item, fromLocationId: ids.location, toLocationId: ids.location2, qty: 1 },
  "POST /stock/orders": { lines: [{ ingredientId: ids.ingredient, packs: 1, packQty: 25, packUnit: "kg" }] },
  "PUT /stock/orders/:id": { note: "Before Friday", lines: [{ ingredientId: ids.ingredient, packs: 2, packQty: 25, packUnit: "kg" }] },
  "POST /stock/orders/:id/join": { orderId: "none" },
  "POST /stock/orders/:id/receive": { lines: [] },
  "PUT /price-alerts/threshold": { percent: 5 },
  "POST /stock/production": { recipeId: ids.recipe, day: "2031-01-05", servings: 4 },
  "PUT /stock/production/:id": { day: "2031-01-06", servings: 6, note: "Friday" },
  "POST /stock/production/:id/send": { shareId: "none" },
  "POST /stock/production/:id/take-back": { shareId: "none" },
  "POST /stock/production-asks": { recipeId: ids.recipe, siteId: "none", fromSiteId: "none", day: "2031-01-05", servings: 4 },
  "POST /stock/production-asks/:id/accept": { day: "2031-01-05", note: "fine" },
  "POST /stock/production-asks/:id/refuse": { note: "no room" },
  "POST /stock/production/:id/finish": { record: false },
  "POST /packs": { ingredientId: ids.ingredient, qty: 5, unit: "kg", priceCents: 500 },
  "POST /barcodes": { ingredientId: ids.ingredient, code: "5412345000013" },
  "PUT /barcodes/:id": { label: "Case" },
  "POST /import/commit": { drafts: [] },
  "POST /invoices/apply": { id: randomUUID(), lines: [] },
  "PUT /apps": { shifts: true },
  "POST /apps/licence": { code: "FCTP1.x.y" },
  "PUT /backoffice/two-step": { twoStep: false },
  "PUT /server-settings": { values: { PRODUCT_NAME: "Bistro" } },
  "POST /server-settings/mail-test": { send: false },
  "POST /server-settings/mail-oauth/start": { clientId: "0ae18060-b5c3-43f8-921e-80a81985b2f5", account: "a@hotmail.com" },
  "POST /sites": { name: "Terrace", hours: { mon: "9-17" } },
  "PATCH /sites/:id": { name: "Bar", hours: { fri: "17-2" } },
  "POST /people": { name: "Ana", positionIds: [ids.position] },
  "PUT /people/:id": { name: "Ana P.", positionIds: [ids.position] },
  "POST /people/:id/contracts": { kind: "student", startsOn: "2031-01-01" },
  "PUT /people/:id/contracts/:contractId": { kind: "fixed", startsOn: "2026-01-01", endsOn: "2026-12-31", weeklyHours: 38 },
  "POST /positions": { name: "Host" },
  "POST /tasks/library": { title: "Wipe down", level: "staff", minutes: 10, steps: ["Spray", "Wipe"] },
  "POST /tasks/library/from-recipe": { recipeId: "r", level: "cook" },
  "PUT /tasks/library/:id": { title: "Wipe down well", steps: ["Spray", "Wipe", "Dry"] },
  "POST /tasks/assignments": { taskId: ids.task, siteId: ids.site, day: "2027-01-05" },
  "POST /tasks/repeats": { taskId: ids.task, siteId: ids.site, repeat: "daily" },
  "PUT /tasks/repeats/:id": { taskId: ids.task, siteId: ids.site, repeat: "daily" },
  "PUT /tasks/assignments/:id/steps/:stepId": { done: true },
  "PUT /tasks/assignments/:id": { start: "09:00" },
  "PUT /tasks/departments": { departments: [{ name: "Bar" }] },
  "PATCH /positions/:id": { name: "Chef" },
  "POST /books/setup": { start: "2031-01-01", end: "2031-12-31" },
  "POST /books/accounts": { code: "799999", name: "Test account", kind: "expense" },
  "PUT /books/accounts/:id": { name: "Renamed" },
  "POST /books/accounts/:id/archive": { archived: true },
  "POST /books/years": { end: "2032-12-31" },
  "POST /books/bills": { vendorName: "Metro", number: "F-1", date: "2031-02-01", lines: [] },
  "POST /books/customers": { name: "Catering Co", vatNumber: "BE0123456789", address: "Street 1", email: "a@b.be", paymentDays: 14 },
  "PUT /books/customers/:id": { name: "Catering Co", vatNumber: "", address: "", email: "", paymentDays: 30 },
  "PUT /books/seller": { name: "Bistro BV", address: "Main St 1", vatNumber: "BE0987654321", iban: "", email: "", phone: "", footer: "" },
  "POST /books/customers/:id/archive": { archived: true },
  "POST /books/sales": { customerId: "none", date: "2031-02-01", lines: [] },
  "POST /books/sales/:id/receive": { date: "2031-02-02", amountCents: 100 },
  "POST /books/takings": { date: "2031-02-01", sales: [], payments: [] },
  "POST /books/bank/lines/:id/book": { kind: "account", code: "656" },
  "POST /books/bank/lines/:id/ignore": { ignored: true },
  "POST /books/vat/file": {
    year: 2031,
    month: 1,
    vatNumber: "x",
    name: "x",
    street: "x",
    postCode: "x",
    city: "x",
    email: "x",
    phone: "x",
  },
  "POST /books/vat/filed": { year: 2031, month: 1, filedOn: "2031-02-01", note: "x" },
  "POST /books/cash/moves": { date: "2031-02-01", amountCents: 100, direction: "in", counter: "bank", description: "x" },
  "POST /books/cash/counts": { date: "2031-02-01", countedCents: 100 },
  "POST /books/bills/:id/pay": { date: "2031-02-02", amountCents: 100 },
  "PUT /books/suppliers/:vendorId": { vatNumber: "BE0123456789", address: "Street 1", iban: "" },
  "POST /books/payments/sepa": { billIds: [], date: "2031-02-02", debtorName: "Bistro", debtorIban: "BE68539007547034" },
  "POST /books/entries": { journalId: "none", date: "2031-02-01", description: "Test", lines: [] },
  "PUT /books/entries/:id": { journalId: "none", date: "2031-02-01", description: "Test", lines: [] },
  "POST /rental/assets": {
    siteId: ids.site,
    name: "Drill",
    kind: "quantity",
    quantity: 3,
    bufferMinutes: 30,
    rates: [{ per: "day", priceCents: 2500 }],
  },
  "PUT /rental/assets/:id": {
    siteId: ids.site,
    name: "Drill",
    kind: "quantity",
    quantity: 3,
    bufferMinutes: 30,
    rates: [{ per: "day", priceCents: 2500 }],
  },
  "POST /rental/assets/:id/blocks": { from: 1_900_000_000_000, to: 1_900_003_600_000, qty: 1, reason: "Service" },
  "POST /rental/customers": { kind: "person", name: "Ann", email: "ann@example.com", phone: "0470 00 00 00" },
  "PUT /rental/customers/:id": { kind: "person", name: "Ann", email: "ann@example.com" },
  "POST /rental/bookings": {
    customerId: ids.customer,
    siteId: ids.site,
    from: 1_900_100_000_000,
    to: 1_900_186_400_000,
    lines: [{ assetId: ids.asset, qty: 1, priceCents: 1000 }],
  },
  "PUT /rental/bookings/:id": {
    customerId: ids.customer,
    siteId: ids.site,
    from: 1_900_100_000_000,
    to: 1_900_186_400_000,
    lines: [{ assetId: ids.asset, qty: 1, priceCents: 1000 }],
  },
  "POST /rental/bookings/:id/status": { status: "confirmed" },
  "POST /books/entries/:id/reverse": { date: "2031-02-02", description: "Back" },
});
/** The row a route with an id in its path works on. */
const fill = (route: string) =>
  route
    .replace("/ingredients/:id", `/ingredients/${ids.ingredient}`)
    .replace("/vendors/:id", `/vendors/${ids.vendor}`)
    .replace("/recipes/:id", `/recipes/${ids.recipe}`)
    .replace("/menu/:id", `/menu/${ids.menu}`)
    .replace("/stock/locations/:id", `/stock/locations/${ids.location}`)
    .replace("/stock/items/:id", `/stock/items/${ids.item}`)
    .replace("/stock/orders/:id", `/stock/orders/${ids.order}`)
    .replace("/stock/production/:id", `/stock/production/${ids.plan}`)
    .replace("/rental/assets/:id", `/rental/assets/${ids.asset}`)
    .replace("/rental/customers/:id", `/rental/customers/${ids.customer}`)
    .replace("/rental/bookings/:id", `/rental/bookings/${ids.booking}`)
    .replace("/sites/:id", `/sites/${ids.site}`)
    .replace("/tasks/library/:id", `/tasks/library/${ids.task}`)
    .replace("/people/:id", `/people/${ids.person}`)
    .replace("/contracts/:contractId", `/contracts/${ids.contract}`)
    .replace("/positions/:id", `/positions/${ids.position}`)
    .replace(/:[a-zA-Z]+/g, randomUUID());

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "y".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  app = createApp({
    db,
    auth,
    baseURL: BASE,
    sealer: sealerFromKey(randomBytes(32).toString("base64")),
    backups: { dir: backupDir, keep: 3, time: { h: 2, m: 30 } },
    log: (message, detail) => errors.push([message, detail]),
    serverSettings: { file: join(backupDir, "foodcost.env"), env: {}, source: {} },
  });
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(o.headers);
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  // Typed again, so routes that ask for the password go on to read their body.
  expect((await call("POST", "/confirm-password", { password: PASSWORD })).status).toBe(200);

  const made = async (path: string, body: unknown) => {
    const res = await call("POST", path, body);
    expect(res.status, `${path}: ${await res.clone().text()}`).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  ids.vendor = await made("/vendors", { name: "Miller" });
  ids.ingredient = await made("/ingredients", { name: "Flour", pack: { priceCents: 1250, qty: 25, unit: "kg" } });
  ids.ingredient2 = await made("/ingredients", { name: "Sugar", pack: { priceCents: 900, qty: 10, unit: "kg" } });
  ids.recipe = await made("/recipes", { name: "Loaf", servings: 10, lines: [{ ingredientId: ids.ingredient, qty: 500, unit: "g" }] });
  ids.menu = await made("/menu", {
    name: "Bread",
    prices: [{ channel: "dine_in", priceCents: 400, vatPercent: 12 }],
    components: [{ recipeId: ids.recipe, qty: 1 }],
  });
  ids.location = await made("/stock/locations", { name: "Store" });
  ids.location2 = await made("/stock/locations", { name: "Kitchen" });
  ids.item = await made("/stock/items", { ingredientId: ids.ingredient, unit: "kg", locationIds: [ids.location, ids.location2] });
  ids.order = await made("/stock/orders", { lines: [{ ingredientId: ids.ingredient, packs: 1, packQty: 25, packUnit: "kg" }] });
  ids.plan = await made("/stock/production", { recipeId: ids.recipe, day: "2031-01-04", servings: 2 });
  // Shift planning is off in an install for food costing until the business switches it on.
  expect(
    (
      await call("PUT", "/apps", {
        shifts: true,
        tasks: true,
        accounting: true,
        quotes: true,
        requests: true,
        mealplan: true,
        foodsafety: true,
        online: true,
        rental: true,
        templates: true,
      })
    ).status,
  ).toBe(200);
  ids.site = await made("/sites", { name: "Second" });
  ids.asset = await made("/rental/assets", { siteId: ids.site, name: "Ladder", kind: "single" });
  ids.customer = await made("/rental/customers", { name: "Bo Rent" });
  ids.booking = await made("/rental/bookings", {
    customerId: ids.customer,
    siteId: ids.site,
    from: 1_900_300_000_000,
    to: 1_900_386_400_000,
    lines: [{ assetId: ids.asset, qty: 1, priceCents: 500 }],
  });
  ids.position = await made("/positions", { name: "Cook" });
  ids.person = await made("/people", { name: "Bo" });
  ids.task = ((await (await call("POST", "/tasks/library", { title: "Sweep" })).json()) as { task: { id: string } }).task.id;
  const withContract = await call("POST", `/people/${ids.person}/contracts`, {
    kind: "fixed",
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  ids.contract = ((await withContract.json()) as { contracts: { id: string }[] }).contracts[0]!.id;
}, 30_000);
afterAll(async () => {
  rmSync(backupDir, { recursive: true, force: true });
  await db.close();
});

describe("request bodies", () => {
  const kitchenRoutes = () =>
    app.routes
      .filter((r) => r.path.startsWith(`${KITCHEN}/`) && ["POST", "PUT", "PATCH"].includes(r.method))
      .map((r) => ({ method: r.method, path: r.path.slice(KITCHEN.length) }))
      .filter((r, i, all) => all.findIndex((x) => x.method === r.method && x.path === r.path) === i);

  it("every shape belongs to a route that exists", () => {
    const routes = new Set(kitchenRoutes().map((r) => `${r.method} ${r.path}`));
    expect(routes.size).toBeGreaterThan(50);
    for (const key of Object.keys(BODY)) expect(routes.has(key), key).toBe(true);
  });

  it("finds a route's shape under any mount point", () => {
    expect(shapeFor("POST", "/api/kitchen/recipes")).toBe(BODY["POST /recipes"]);
    expect(shapeFor("PUT", "/api/v1/stock/orders/:id")).toBe(BODY["PUT /stock/orders/:id"]);
    expect(shapeFor("POST", "/api/kitchen/nothing/here")).toBeNull();
  });

  it("says which field is wrong, in plain words", () => {
    const wrong = (value: unknown) => {
      try {
        checkShape(BODY["POST /recipes"], value);
      } catch (e) {
        return { message: (e as Error).message, field: (e as { field?: string }).field ?? null };
      }
      return null;
    };
    expect(wrong(null)).toEqual({ message: "The request must be a JSON object with named fields.", field: null });
    expect(wrong({ name: "x", servings: 1, lines: "abc" })).toEqual({ message: '"lines" must be a list.', field: "lines" });
    expect(wrong({ name: "x", servings: 1, lines: [null] })).toEqual({
      message: '"lines, item 1" must be a group of fields.',
      field: "lines",
    });
    expect(wrong({ name: 5, servings: 1, lines: [] })).toEqual({ message: '"name" must be text.', field: "name" });
    // A field the shape doesn't name is passed on, not dropped.
    expect(checkShape(BODY["POST /vendors"], { name: "Mill", extra: 1 })).toEqual({ name: "Mill", extra: 1 });
  });

  it("no route answers a server error to a body it didn't expect, and a body that isn't an object is a 400", async () => {
    const bad: string[] = [];
    for (const r of kitchenRoutes()) {
      const shaped = `${r.method} ${r.path}` in BODY;
      for (const raw of ["{}", "null", "[]", '"words"', "5", "true", "{", ""]) {
        const res = await send(r.method, fill(r.path), raw);
        if (res.status >= 500) bad.push(`${r.method} ${r.path} <- ${raw || "(empty)"}: ${res.status}`);
        else if (shaped && raw !== "{}" && res.status !== 400 && res.status !== 404)
          bad.push(`${r.method} ${r.path} <- ${raw || "(empty)"}: ${res.status}, expected 400`);
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it("a wrong kind of value in any named field is never a server error", async () => {
    const values: unknown[] = [
      null,
      5,
      -1,
      1.5,
      1e308,
      "words",
      "",
      true,
      [],
      {},
      [null],
      [5],
      ["words"],
      [{}],
      [[]],
      { a: 1 },
      { id: null },
    ];
    const samples = good();
    const bad: string[] = [];
    let sent = 0;
    for (const [key, shape] of Object.entries(BODY)) {
      const [method, route] = key.split(" ") as [string, string];
      const fields = Object.keys((shape as z.ZodObject).shape);
      for (const base of [{}, ...(samples[key] ? [samples[key] as Record<string, unknown>] : [])]) {
        for (const field of fields) {
          for (const value of values) {
            const res = await call(method, fill(route), { ...base, [field]: value });
            sent++;
            if (res.status >= 500)
              bad.push(`${key} <- ${field}: ${JSON.stringify(value)} (${Object.keys(base).length ? "in a good body" : "alone"})`);
          }
        }
      }
    }
    expect(sent).toBeGreaterThan(3000);
    expect(bad).toEqual([]);
  }, 300_000);

  it("one wrong thing inside a list item or a nested group is never a server error", async () => {
    const values: unknown[] = [null, 5, "words", true, [], {}, [null]];
    const samples = good();
    const bad: string[] = [];
    for (const [key, sample] of Object.entries(samples)) {
      const [method, route] = key.split(" ") as [string, string];
      for (const [field, inner] of Object.entries(sample as Record<string, unknown>)) {
        const target = Array.isArray(inner) ? inner[0] : inner;
        if (!target || typeof target !== "object") continue;
        for (const sub of Object.keys(target)) {
          for (const value of values) {
            const changed = { ...(target as object), [sub]: value };
            const body = { ...(sample as object), [field]: Array.isArray(inner) ? [changed] : changed };
            const res = await call(method, fill(route), body);
            if (res.status >= 500) bad.push(`${key} <- ${field}.${sub}: ${JSON.stringify(value)}`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);
});
