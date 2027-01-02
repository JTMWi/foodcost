import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { recordLastRun } from "@foodcost/backup";
import { builtinFoods, foodLists } from "@foodcost/importer";
import { connect, createRow, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { vi } from "vitest";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
let cook: string;
let manager: string;
let companyId: string;
const backupDir = mkdtempSync(join(tmpdir(), "fc-routes-backup-"));

/** Content-Length, as a browser sends it with a file (uploads without it are refused). */
const len = (data: Uint8Array | string) => ({
  "content-length": String(typeof data === "string" ? Buffer.byteLength(data) : data.byteLength),
});
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown) =>
  app.request(`${BASE}/api/kitchen${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const sent: string[] = [];
  const cfg: AuthConfig = {
    db,
    secret: "y".repeat(40),
    baseURL: BASE,
    sendInvitation: async (i) => {
      sent.push(i.url);
    },
  };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, backups: { dir: backupDir, keep: 3, time: { h: 2, m: 30 } } });

  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  await auth.api.createInvitation({
    headers: new Headers({ cookie: owner }),
    body: { email: "cook@example.com", role: "cook", organizationId: company!.id },
  });
  const k = await auth.api.signUpEmail({
    headers: new Headers({ "x-invitation-id": sent[0]!.split("/").at(-1)! }),
    body: { email: "cook@example.com", password: PASSWORD, name: "Cook" },
    returnHeaders: true,
  });
  cook = cookies(k.headers);
  await auth.api.acceptInvitation({ headers: new Headers({ cookie: cook }), body: { invitationId: sent[0]!.split("/").at(-1)! } });
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: cook }), body: { organizationId: company!.id } });
  await auth.api.createInvitation({
    headers: new Headers({ cookie: owner }),
    body: { email: "manager@example.com", role: "manager", organizationId: company!.id },
  });
  const managerInvite = sent[1]!.split("/").at(-1)!;
  const m = await auth.api.signUpEmail({
    headers: new Headers({ "x-invitation-id": managerInvite }),
    body: { email: "manager@example.com", password: PASSWORD, name: "Manager" },
    returnHeaders: true,
  });
  manager = cookies(m.headers);
  await auth.api.acceptInvitation({ headers: new Headers({ cookie: manager }), body: { invitationId: managerInvite } });
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: manager }), body: { organizationId: company!.id } });
  companyId = company!.id;
}, 30_000);
afterAll(async () => {
  rmSync(backupDir, { recursive: true, force: true });
  await db.close();
});

describe("kitchen API", () => {
  let flour: string;
  let bread: string;

  it("asks for sign-in", async () => {
    expect((await call("/recipes", "")).status).toBe(401);
  });

  it("lets the owner build a price list and a recipe", async () => {
    const res = await call("/ingredients", owner, "POST", { name: "Flour", pack: { priceCents: 3000, qty: 25, unit: "kg" } });
    expect(res.status).toBe(201);
    flour = (await res.json()).id;
    const r = await call("/recipes", owner, "POST", { name: "Bread", servings: 2, lines: [{ ingredientId: flour, qty: 500, unit: "g" }] });
    expect(r.status).toBe(201);
    bread = (await r.json()).id;
    const detail = await (await call(`/recipes/${bread}`, owner)).json();
    expect(detail.totals.perServingCents).toBeCloseTo(30, 9);
  });

  it("explains a bad input next to the field", async () => {
    const res = await call("/ingredients", owner, "POST", { name: "Salt", pack: { priceCents: 100, qty: 1, unit: "handful" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Choose a unit from the list.", field: "pack.unit" });
  });

  it("never sends a cook prices or costs, and refuses their price edits", async () => {
    const list = await call("/ingredients", cook);
    expect(list.status).toBe(200);
    const text = await list.text();
    expect(text).toContain("Flour");
    expect(text).not.toMatch(/price|cents|pack/i);
    const recipe = await (await call(`/recipes/${bread}`, cook)).text();
    expect(recipe).not.toMatch(/cost|cents|totals/i);
    // A cook may add an ingredient by name (never with a price), and still not change or remove one.
    const sugar = await call("/ingredients", cook, "POST", { name: "Sugar", pack: { priceCents: 100, qty: 1, unit: "kg" } });
    expect(sugar.status).toBe(201);
    const sugarId = (await sugar.json()).id;
    expect((await (await call("/ingredients", owner)).json()).find((x: { id: string }) => x.id === sugarId).pack.priceCents).toBeNull();
    expect((await call(`/ingredients/${sugarId}`, cook, "PATCH", { name: "Sugar 2" })).status).toBe(403);
    expect((await call(`/ingredients/${sugarId}`, cook, "DELETE")).status).toBe(403);
    expect((await call(`/ingredients/${sugarId}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/recipes/${bread}`, cook, "DELETE")).status).toBe(403);
    expect((await call("/history", cook)).status).toBe(403);
    expect((await call("/vendors", cook)).status).toBe(403);
  });

  it("adds several ingredients in one save, refuses all of them when one line is wrong, and undoes them together", async () => {
    const items = [{ name: "Bulk saffron" }, { name: "Bulk olive oil", pack: { priceCents: 3250, qty: 5, unit: "l" } }];
    const res = await call("/ingredients/bulk", owner, "POST", { items });
    expect(res.status).toBe(201);
    const { ids, batchId } = await res.json();
    expect(ids).toHaveLength(2);
    const names = async () => (await (await call("/ingredients", owner)).json()).map((x: { name: string }) => x.name);
    expect(await names()).toEqual(expect.arrayContaining(["Bulk saffron", "Bulk olive oil"]));

    // One wrong line (a name that is taken) saves none and names the line.
    const bad = await call("/ingredients/bulk", owner, "POST", { items: [{ name: "Bulk new one" }, { name: "Bulk saffron" }] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/^Line 2 \(Bulk saffron\)/);
    expect(await names()).not.toContain("Bulk new one");

    // A cook may not change prices, so may not add in bulk.
    expect((await call("/ingredients/bulk", cook, "POST", { items: [{ name: "Cook bulk" }] })).status).toBe(403);

    expect((await call(`/history/${batchId}/undo`, owner, "POST")).status).toBe(200);
    expect(await names()).not.toContain("Bulk saffron");
  });

  it("lets a cook edit a recipe, and the owner undo it", async () => {
    const res = await call(`/recipes/${bread}`, cook, "PUT", {
      name: "Bread",
      servings: 4,
      lines: [{ ingredientId: flour, qty: 600, unit: "g" }],
    });
    expect(res.status).toBe(200);
    const { batchId } = await res.json();
    expect((await call(`/history/${batchId}/undo`, owner, "POST")).status).toBe(200);
    const back = await (await call(`/recipes/${bread}`, owner)).json();
    expect(back.servings).toBe(2);
    const again = await call(`/history/${batchId}/undo`, owner, "POST");
    expect(again.status).toBe(409);
    expect((await again.json()).error).toMatch(/already undone/);
  });

  it("lists saves with who made them, and marks an undone save", async () => {
    const res = await call(`/recipes/${bread}`, cook, "PUT", {
      name: "Bread",
      servings: 3,
      lines: [{ ingredientId: flour, qty: 500, unit: "g" }],
    });
    const { batchId } = await res.json();
    expect((await call("/history/saves", cook)).status).toBe(403);
    let saves = await (await call("/history/saves", owner)).json();
    const mine = saves.find((b: { batchId: string }) => b.batchId === batchId);
    expect(mine).toMatchObject({ op: "update", undone: false, isUndo: false });
    expect(mine.labels[0]).toBe("Recipe Bread");
    expect(typeof mine.by).toBe("string");
    expect((await call(`/history/${batchId}/undo`, owner, "POST")).status).toBe(200);
    saves = await (await call("/history/saves", owner)).json();
    expect(saves[0]).toMatchObject({ isUndo: true, undone: false });
    expect(saves.find((b: { batchId: string }) => b.batchId === batchId).undone).toBe(true);
  });

  it("prices a menu item for the owner and hides the money from a cook", async () => {
    const settings = await (await call("/menu-settings", owner)).json();
    expect(settings).toMatchObject({ targetPercent: 30, vat: { dine_in: 12, takeaway: 6 }, pricesIncludeTax: true });
    const res = await call("/menu", owner, "POST", {
      name: "Bread basket",
      prices: [{ channel: "dine_in", priceCents: 336, vatPercent: 12 }],
      components: [{ recipeId: bread, qty: 1 }],
    });
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const item = await (await call(`/menu/${id}`, owner)).json();
    // 30 cents against a net 3.00: 10% food cost.
    expect(item.channels[0].foodCostPercent).toBeCloseTo(10, 9);
    const forCook = await call(`/menu/${id}`, cook);
    expect(forCook.status).toBe(200);
    expect(await forCook.text()).not.toMatch(/cents|channels|"prices"|cost/i);
    expect(await (await call("/menu", cook)).text()).not.toMatch(/cents|"main"/i);
    expect((await call(`/menu/${id}`, cook, "PUT", { name: "Basket", prices: [], components: [] })).status).toBe(403);
    expect((await call("/menu-settings", cook, "PUT", settings)).status).toBe(403);
    const bad = await call("/menu", owner, "POST", { name: "Bread basket", prices: [], components: [] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).field).toBe("name");
  });

  it("lets a cook count stock but not set it up", async () => {
    const loc = await call("/stock/locations", owner, "POST", { name: "Walk-in cooler" });
    expect(loc.status).toBe(201);
    const locationId = (await loc.json()).id;
    const item = await call("/stock/items", owner, "POST", { ingredientId: flour, unit: "kg", minQty: 10, locationIds: [locationId] });
    expect(item.status).toBe(201);
    const itemId = (await item.json()).id;
    expect((await call("/stock/locations", cook, "POST", { name: "Bar" })).status).toBe(403);
    const count = await call("/stock/count", cook, "PUT", { itemId, locationId, qty: 12.5 });
    expect(count.status).toBe(200);
    const view = await (await call("/stock", cook)).json();
    expect(view.items[0]).toMatchObject({ name: "Flour", total: 12.5, low: false });
    expect(JSON.stringify(view)).not.toMatch(/price|cents/i);

    // Thrown away without saying why is refused here, not only on the screens.
    const noReason = await call("/stock/used", cook, "POST", { kind: "wasted", ingredientId: flour, qty: 1, unit: "g" });
    expect([noReason.status, (await noReason.json()).field]).toEqual([400, "reason"]);
    const wasted = await call("/stock/used", cook, "POST", {
      kind: "wasted",
      ingredientId: flour,
      qty: 500,
      unit: "g",
      userId: "someone-else",
      reason: "Other",
      training: true,
    });
    expect(wasted.status).toBe(201);
    expect((await wasted.json()).moves[0]).toMatchObject({ qty: 0.5, unit: "kg" });
    expect((await (await call("/stock", cook)).json()).items[0].total).toBe(12);
    // Stock can be asked for per group: flour is food, so the non-food side is empty.
    expect((await (await call("/stock?group=food", cook)).json()).items).toHaveLength(1);
    expect((await (await call("/stock?group=nonfood", cook)).json()).items).toEqual([]);
    expect((await call("/stock?group=everything", cook)).status).toBe(400);
    expect((await call("/stock/used", cook, "POST", { kind: "sold", menuItemId: "x", qty: 1 })).status).toBe(403);
  });

  it("keeps import to managers and refuses a token without a seal key", async () => {
    expect((await call("/import/settings", cook)).status).toBe(403);
    expect((await call("/import/preview", cook, "POST", { urls: ["https://example.com/"] })).status).toBe(403);
    const settings = await call("/import/settings", owner);
    expect(await settings.json()).toEqual({ mealie: { url: "", tokenSet: false, configured: false }, learned: 0, editable: true });
    const token = await call("/import/settings", owner, "PUT", { mealie: { url: "http://192.168.1.9:9925/", token: "abc" } });
    expect(token.status).toBe(400);
    expect((await token.json()).field).toBe("token");
    const empty = await call("/import/preview", owner, "POST", {});
    expect(empty.status).toBe(400);
    const blocked = await call("/import/preview", owner, "POST", { urls: ["http://127.0.0.1:1/recipe"] });
    expect((await blocked.json()).errors[0].error).toMatch(/private network/);
  });

  it("keeps price history and cost trends from cooks", async () => {
    expect((await call("/price-changes", cook)).status).toBe(403);
    expect((await call("/price-alerts", cook)).status).toBe(403);
    const alerts = await call("/price-alerts", owner);
    expect(await alerts.json()).toMatchObject({ thresholdPercent: 10, windowDays: 30, editable: true });
    expect((await call("/price-alerts/threshold", owner, "PUT", { percent: 15 })).status).toBe(200);
    expect((await call("/price-changes?days=0", owner)).status).toBe(400);
  });
  it("keeps cost reports from cooks and sends CSV as a private download", async () => {
    expect((await call("/reports/costs?of=recipes&format=csv", cook)).status).toBe(403);
    expect((await call("/reports/costs?of=menu", cook)).status).toBe(403);
    const csv = await call("/reports/costs?of=recipes&format=csv&sep=semicolon", owner);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="recipe-costs-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(csv.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await csv.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes).split("\r\n")[0]).toBe(
      "Recipe;Servings;Total cost;Cost per serving;Missing prices;Contains;May contain;Allergens not checked;Vegetarian;Vegan",
    );
    const menu = await call("/reports/costs?of=menu", owner);
    expect((await menu.json()).columns[0]).toEqual(["name", "Dish"]);
  });
  it("takes recipe photos up to the picture limit and serves them privately", async () => {
    const upload = (bytes: Uint8Array, who = owner) =>
      app.request(`${BASE}/api/kitchen/images`, {
        method: "POST",
        headers: { cookie: who, origin: BASE, "content-type": "image/jpeg", ...len(bytes) },
        body: bytes as Uint8Array<ArrayBuffer>,
      });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(2 * 1024 * 1024).fill(1)]);
    const up = await upload(jpeg);
    expect(up.status).toBe(201);
    const { id } = await up.json();
    expect((await upload(new TextEncoder().encode("<svg onload=alert(1)>not a picture</svg>"))).status).toBe(400);
    expect((await upload(new Uint8Array(7 * 1024 * 1024))).status).toBe(413);
    const got = await call(`/images/${id}`, cook);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/jpeg");
    expect(got.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect((await got.arrayBuffer()).byteLength).toBe(jpeg.length);
    // JSON bodies keep the small limit.
    expect(
      (
        await app.request(`${BASE}/api/kitchen/recipes`, {
          method: "POST",
          headers: { cookie: owner, origin: BASE, "content-type": "application/json" },
          body: JSON.stringify({ name: "x".repeat(2 * 1024 * 1024) }),
        })
      ).status,
    ).toBe(413);
    const r = await call("/recipes", owner, "POST", { name: "Photo cake", servings: 8, lines: [], photos: [id] });
    expect(r.status).toBe(201);
    expect((await (await call(`/recipes/${(await r.json()).id}`, cook)).json()).photos).toEqual([id]);
  });
  it("keeps nutrition lookups to price editors and refuses a USDA key without a seal key", async () => {
    expect((await call("/nutrition/search?q=flour", cook)).status).toBe(403);
    expect((await call("/nutrition/settings", cook)).status).toBe(403);
    expect(await (await call("/nutrition/settings", owner)).json()).toEqual({
      usda: { enabled: true, keySet: false, usingDemoKey: true },
      off: { enabled: true },
      lists: foodLists().map((l) => ({
        key: l.key,
        name: l.name,
        credit: l.credit,
        licence: l.licence,
        url: l.url,
        published: l.published,
        foods: l.foods,
        follows: l.follows,
        enabled: true,
      })),
      editable: true,
    });
    const key = await call("/nutrition/settings", owner, "PUT", { usda: { key: "abc" } });
    expect(key.status).toBe(400);
    expect((await key.json()).field).toBe("usda.key");
    expect((await call("/nutrition/search?q=f", owner)).status).toBe(400);
    expect((await call("/nutrition/detail?source=usda&id=../x", owner)).status).toBe(400);
  });
  it("keeps other pack sizes to price editors, shows prices only to those who see costs, and refuses a unit that measures something else", async () => {
    const ing = await (
      await call("/ingredients", owner, "POST", { name: "Pack flour", pack: { priceCents: 900, qty: 10, unit: "kg" } })
    ).json();
    const made = await call("/packs", owner, "POST", { ingredientId: ing.id, qty: 5, unit: "kg", priceCents: 500 });
    expect(made.status).toBe(201);
    expect((await call("/packs", cook, "POST", { ingredientId: ing.id, qty: 1, unit: "kg" })).status).toBe(403);
    const wrong = await call("/packs", owner, "POST", { ingredientId: ing.id, qty: 1, unit: "l" });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).field).toBe("unit");
    const seen = await (await call(`/packs?ingredientId=${ing.id}`, owner)).json();
    expect(seen).toMatchObject([{ qty: 5, unit: "kg", priceCents: 500 }]);
    // A cook sees the sizes, never the price.
    const cooks = await (await call(`/packs?ingredientId=${ing.id}`, cook)).json();
    expect(cooks).toHaveLength(1);
    expect(JSON.stringify(cooks)).not.toMatch(/cents/i);
    expect((await call(`/packs/${seen[0].id}`, cook, "DELETE")).status).toBe(403);
    expect((await call(`/packs/${seen[0].id}`, owner, "DELETE")).status).toBe(200);
    expect(await (await call(`/packs?ingredientId=${ing.id}`, owner)).json()).toEqual([]);
    // Taken off again so the counts of the backup tests that follow stay as they were.
    expect((await call(`/ingredients/${ing.id}`, owner, "DELETE")).status).toBe(200);
  });
  it("answers the details of a built-in food without asking USDA, for price editors only", async () => {
    const food = builtinFoods("usda-foundation").find((f) => f.gramsPerMl != null)!;
    expect(await (await call(`/nutrition/detail?source=usda&id=${food.id}`, owner)).json()).toMatchObject({ gramsPerMl: food.gramsPerMl });
    expect((await call(`/nutrition/detail?source=usda&id=${food.id}`, cook)).status).toBe(403);
  });
  it("links barcodes for price editors, lets cooks scan, and keeps services to admins", async () => {
    const made = await call("/barcodes", owner, "POST", {
      create: { name: "Oat milk", pack: { priceCents: 199, qty: 1, unit: "l" } },
      code: "5411188112345",
    });
    expect(made.status).toBe(201);
    const code = await made.json();
    expect(code).toMatchObject({ code: "5411188112345", ingredient: "Oat milk", internal: false });
    expect((await call("/barcodes", cook, "POST", { ingredientId: code.ingredientId })).status).toBe(403);
    const scan = await (await call("/barcodes/lookup?code=5411188112345", cook)).json();
    expect(scan).toMatchObject({ known: true, barcode: { ingredient: "Oat milk" } });
    expect((await call("/barcodes/lookup?code=a b", cook)).status).toBe(400);
    // A code can say which pack it is on: a scan of the case then stands for 6 litres. Only price editors set it.
    const pack = await (await call("/packs", owner, "POST", { ingredientId: code.ingredientId, qty: 6, unit: "l" })).json();
    const caseCode = await call("/barcodes", owner, "POST", { ingredientId: code.ingredientId, code: "5411188112352", packId: pack.id });
    expect(caseCode.status).toBe(201);
    const caseJson = await caseCode.json();
    expect(caseJson).toMatchObject({ packId: pack.id, packQty: 6, packUnit: "l" });
    expect((await (await call("/barcodes/lookup?code=5411188112352", cook)).json()).barcode).toMatchObject({ packQty: 6, packUnit: "l" });
    expect((await call(`/barcodes/${caseJson.id}`, cook, "PUT", { packId: null })).status).toBe(403);
    const wrongPack = await call("/barcodes", owner, "POST", { ingredientId: code.ingredientId, code: "5411188112369", packId: "nope" });
    expect(wrongPack.status).toBe(400);
    expect((await wrongPack.json()).field).toBe("packId");
    const back = await call(`/barcodes/${caseJson.id}`, owner, "PUT", { packId: null });
    expect(await back.json()).toMatchObject({ packId: null, packQty: 1, packUnit: "l" });
    // Taken off again so the counts of the backup tests that follow stay as they were.
    expect((await call(`/barcodes/${caseJson.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/packs/${pack.id}`, owner, "DELETE")).status).toBe(200);
    const dup = await call("/barcodes", owner, "POST", { create: { name: "Soy milk" }, code: "5411188112345" });
    expect(dup.status).toBe(400);
    expect((await call("/ingredients", owner)).status).toBe(200);
    expect((await (await call("/ingredients", owner)).json()).some((x: { name: string }) => x.name === "Soy milk")).toBe(false);
    // A scanned product needs only a name too.
    const bare = await call("/barcodes", owner, "POST", { create: { name: "Mystery tin" }, code: "5411188199991" });
    expect(bare.status).toBe(201);
    const tin = await bare.json();
    expect(tin).toMatchObject({ ingredient: "Mystery tin" });
    expect((await call(`/ingredients/${tin.ingredientId}`, owner, "DELETE")).status).toBe(200);
    expect((await call("/barcodes/services", owner, "PUT", { services: [{ id: "off", enabled: true }] })).status).toBe(200);
    expect((await call("/barcodes/services", cook, "PUT", { services: [] })).status).toBe(403);
    expect(await (await call("/barcodes/services", cook)).json()).toEqual({
      services: [{ id: "off", name: "Open Food Facts" }],
      editable: false,
    });
    expect((await call(`/barcodes/${code.id}`, owner, "DELETE")).status).toBe(200);
  });
  it("reads a label scale's code: the product part names the ingredient, the rest is grams", async () => {
    const withCheck = (body12: string) => {
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 ? 3 : 1);
      return body12 + String((10 - (sum % 10)) % 10);
    };
    const label = withCheck("212345601250");
    expect(await (await call("/barcodes/scale-labels", owner)).json()).toMatchObject({ enabled: false, valueDigits: 5, editable: true });
    const made = await (await call("/barcodes", owner, "POST", { create: { name: "Label cheese" }, code: "2123456" })).json();
    // Off: the label is just an unknown code.
    expect(await (await call(`/barcodes/lookup?code=${label}`, owner)).json()).toMatchObject({ known: false });
    expect((await call("/barcodes/scale-labels", owner, "PUT", { enabled: true, valueDigits: 6 })).status).toBe(400);
    expect((await call("/barcodes/scale-labels", cook, "PUT", { enabled: true, valueDigits: 5 })).status).toBe(403);
    expect((await call("/barcodes/scale-labels", owner, "PUT", { enabled: true, valueDigits: 5 })).status).toBe(200);
    expect(await (await call("/barcodes/scale-labels", cook)).json()).toMatchObject({ enabled: true, editable: false });
    expect(await (await call(`/barcodes/lookup?code=${label}`, owner)).json()).toMatchObject({
      known: true,
      grams: 1250,
      barcode: { ingredient: "Label cheese" },
    });
    // A wrong check digit is not a label.
    expect(await (await call(`/barcodes/lookup?code=${label.slice(0, 12)}${(Number(label[12]) + 1) % 10}`, owner)).json()).toMatchObject({
      known: false,
    });
    // Tidy up: switch off and remove the ingredient so other counts stay as they were.
    await call("/barcodes/scale-labels", owner, "PUT", { enabled: false, valueDigits: 5 });
    expect((await call(`/barcodes/${made.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/ingredients/${made.ingredientId}`, owner, "DELETE")).status).toBe(200);
  });
  it("imports invoices for price editors only, with a size limit and the file kept for download", async () => {
    const raw = (path: string, cookie: string, data: Uint8Array | string) =>
      app.request(`${BASE}/api/kitchen${path}`, {
        method: "POST",
        headers: { cookie, origin: BASE, "content-type": "application/octet-stream", ...len(data) },
        body: data as BodyInit,
      });
    const csv = "Description;Qty;Unit price;Total\nPlain flour 25 kg;2;34,50;69,00\nSea salt 1 kg;1;2,00;2,00\n";
    expect((await raw("/invoices/preview?reader=builtin&filename=d.csv", cook, csv)).status).toBe(403);
    expect((await call("/invoices", cook)).status).toBe(403);
    expect((await raw("/invoices/preview?reader=tesseract", owner, csv)).status).toBe(400);
    expect((await raw("/invoices/preview?reader=builtin", owner, "\u0001\u0002 not a file")).status).toBe(422);
    const big = await raw("/invoices/preview", owner, new Uint8Array(12 * 1024 * 1024 + 10));
    expect(big.status).toBe(413);
    const res = await raw("/invoices/preview?reader=builtin&filename=d.csv&vendorName=Metro", owner, csv);
    expect(res.status).toBe(201);
    const p = await res.json();
    expect(p.lines.map((l: { match: { ingredient: string } }) => l.match.ingredient)).toEqual(["Flour", ""]);
    const lines = [
      { ingredientId: p.lines[0].match.ingredientId, priceCents: 3450, packQty: 25, packUnit: "kg", description: "Plain flour 25 kg" },
      { skip: true },
    ];
    expect((await call("/invoices/apply", cook, "POST", { id: p.id, lines })).status).toBe(403);
    const dry = await (await call("/invoices/apply", owner, "POST", { id: p.id, lines, dryRun: true })).json();
    expect(dry.recipes[0].name).toBe("Bread");
    const done = await call("/invoices/apply", owner, "POST", { id: p.id, vendorName: "Metro", lines });
    expect(done.status).toBe(200);
    expect((await call("/invoices/apply", owner, "POST", { id: p.id, lines })).status).toBe(409);
    const list = await (await call("/invoices", owner)).json();
    expect(list.map((x: { vendorName: string }) => x.vendorName)).toEqual(["Metro"]);
    const file = await call(`/invoices/${p.id}/file`, owner);
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="d.csv"');
    expect(await file.text()).toBe(csv);
    expect((await call("/invoices/settings", owner)).status).toBe(200);
    expect((await call("/invoices/settings", cook)).status).toBe(403);
    expect((await call("/invoices/settings", owner, "PUT", { ocr: "yes" })).status).toBe(400);
    expect((await call("/invoices/settings/test", cook, "POST", {})).status).toBe(403);
    const noKey = await call("/invoices/settings/test", owner, "POST", { provider: "anthropic" });
    expect([noKey.status, (await noKey.json()).field]).toEqual([400, "ai.key"]);
  });

  it("makes, downloads, compares and restores backups for owners and admins only", async () => {
    expect((await call("/backups", cook)).status).toBe(403);
    const info = await (await call("/backups", owner)).json();
    expect(info).toMatchObject({
      files: [],
      encryption: "off",
      schedule: { time: "02:30", keep: 3 },
      lastRun: null,
      overdue: false,
      notice: null,
      serverCopy: null,
      locations: [],
      sealKey: false,
    });
    const made = await call("/backups", owner, "POST");
    expect(made.status).toBe(201);
    const file = await made.json();
    // Flour, Salt and the archived "Mystery tin" (an ingredient with a barcode is archived, not deleted).
    expect(file).toMatchObject({ kind: "manual", encrypted: false, counts: { ingredients: 3 } });
    // Downloading, deleting and restoring ask for the password again.
    const asked = await call(`/backups/files/${file.name}`, owner);
    expect(asked.status).toBe(403);
    expect(await asked.json()).toMatchObject({ reauth: true });
    expect((await call("/confirm-password", owner, "POST", { password: "not my password" })).status).toBe(400);
    expect((await call("/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    const dl = await call(`/backups/files/${file.name}`, owner);
    expect(dl.headers.get("content-type")).toBe("application/zip");
    const bytes = new Uint8Array(await dl.arrayBuffer());
    expect((await call("/backups/files/..%2F..%2Fetc%2Fpasswd", owner)).status).toBe(400);
    expect((await call("/backups/encryption", owner, "PUT", { passphrase: "long enough", again: "long enough" })).status).toBe(400);

    await call(`/ingredients/${flour}`, owner, "PATCH", { pack: { priceCents: 9999, qty: 25, unit: "kg" } });
    const up = await app.request(`${BASE}/api/kitchen/backups/upload`, {
      method: "PUT",
      headers: { cookie: owner, origin: BASE, "content-type": "application/octet-stream", ...len(bytes) },
      body: bytes,
    });
    expect(up.status).toBe(200);
    const cmp = await up.json();
    expect(cmp.conflicts.map((x: { name: string; diff: string }) => [x.name, x.diff])).toEqual([["Flour", "pack price: 99.99 → 34.50"]]);
    const bad = await app.request(`${BASE}/api/kitchen/backups/upload`, {
      method: "PUT",
      headers: { cookie: owner, origin: BASE, ...len("not a backup") },
      body: "not a backup",
    });
    expect(bad.status).toBe(422);
    const done = await call("/backups/restore", owner, "POST", { id: cmp.id, defaultChoice: "backup" });
    expect(done.status).toBe(200);
    const r = await done.json();
    expect(r).toMatchObject({ replaced: { ingredient: 1 }, from: "uploaded file" });
    expect(r.safetyCopy).toMatch(/^foodcost-pre-restore-/);
    expect((await call("/backups/restore", owner, "POST", { id: cmp.id })).status).toBe(410);
    const list = await (await call("/ingredients", owner)).json();
    expect(list.find((i: { id: string }) => i.id === flour).pack.priceCents).toBe(3450);
    expect((await call(`/history/${r.batchId}/undo`, owner, "POST")).status).toBe(200);

    const loc = await call("/backups/locations", owner, "POST", { type: "webdav", cfg: { url: "http://127.0.0.1:9/dav" }, auto: true });
    expect(loc.status).toBe(200);
    const l = await loc.json();
    expect(l).toMatchObject({ name: "WebDAV (Nextcloud, NAS…)", hasSecret: false, auto: true });
    const test = await call("/backups/locations/test", owner, "POST", { id: l.id });
    expect(test.status).toBe(502);
    expect((await test.json()).error).toMatch(/private network/);
    expect((await call(`/backups/locations/${l.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/backups/files/${file.name}`, owner, "DELETE")).status).toBe(200);
  });

  it("makes a backup of parts, with what they need, and refuses a part it does not know", async () => {
    const info = (await (await call("/backups", owner)).json()) as { parts: { id: string; needs: string[] }[] };
    expect(info.parts.map((p) => p.id)).toEqual([
      "inventory",
      "stock",
      "recipes",
      "menu",
      "production",
      "shifts",
      "tasks",
      "books",
      "loyalty",
      "rental",
    ]);
    expect(info.parts.find((p) => p.id === "menu")!.needs).toEqual(["recipes", "inventory"]);
    expect((await call("/backups", cook, "POST", { parts: ["recipes"] })).status).toBe(403);
    for (const parts of [["accounts"], [], "recipes", [1]]) expect((await call("/backups", owner, "POST", { parts })).status).toBe(400);
    const made = await call("/backups", owner, "POST", { parts: ["recipes"] });
    expect(made.status).toBe(201);
    const file = (await made.json()) as { name: string; kind: string; parts: string[]; counts: Record<string, number> };
    expect(file).toMatchObject({ kind: "part", parts: ["inventory", "recipes"], counts: { ingredients: 3, staff: 0, events: 0 } });
    expect(file.name).toMatch(/^foodcost-part-ir-\d{8}-\d{6}\.zip$/);
    // Compared like any backup: the answer says which parts the file holds.
    const cmp = (await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json()) as { info: { parts: string[] } };
    expect(cmp.info.parts).toEqual(["inventory", "recipes"]);
    // All ten parts is a backup of everything.
    const all = await call("/backups", owner, "POST", { parts: ["stock", "menu", "production", "tasks", "books", "loyalty", "rental"] });
    const whole = (await all.json()) as { name: string; kind: string };
    expect(whole.kind).toBe("manual");
    expect((await call("/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    for (const name of [file.name, whole.name]) expect((await call(`/backups/files/${name}`, owner, "DELETE")).status).toBe(200);
  });
  it("asks for the password again before a backup is sent out: a new place, a copy to it, a new passphrase", async () => {
    // A session that has not typed the password lately (a new sign-in), for the owner.
    const o = await auth.api.signInEmail({ body: { email: "owner@example.com", password: PASSWORD }, returnHeaders: true });
    const fresh = cookies(o.headers);
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie: fresh }), body: { organizationId: companyId } });
    const place = { type: "webdav", cfg: { url: "http://127.0.0.1:9/dav" } };
    const asked = [
      await call("/backups/locations", fresh, "POST", place),
      await call("/backups/locations/someplace/copy", fresh, "POST", { file: "x.zip" }),
      await call("/backups/encryption", fresh, "PUT", { passphrase: "long enough", again: "long enough" }),
    ];
    for (const r of asked) {
      expect(r.status).toBe(403);
      expect(await r.json()).toMatchObject({ reauth: true });
    }
    expect((await call("/backups/locations", owner, "GET")).status).not.toBe(403);
    // After typing it, the same calls go through.
    expect((await call("/confirm-password", fresh, "POST", { password: PASSWORD })).status).toBe(200);
    const saved = await call("/backups/locations", fresh, "POST", { ...place, allowPrivate: true });
    expect(saved.status).toBe(200);
    const id = (await saved.json()).id;
    const copy = await call(`/backups/locations/${id}/copy`, fresh, "POST", { file: "nothing-here.zip" });
    expect(copy.status).toBe(400);
    expect((await call("/backups/encryption", fresh, "PUT", { passphrase: "short", again: "short" })).status).toBe(400);
    expect((await call(`/backups/locations/${id}`, fresh, "DELETE")).status).toBe(200);
    // Each is in the security log, without the address's password.
    const log = await (await call("/security-log", owner)).json();
    const kinds = log.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain("backup.location_saved");
    expect(JSON.stringify(log)).not.toMatch(/secret|passphrase/i);
  });

  it("tells owners and admins, and nobody else, when the nightly backup failed or the passphrase can't be opened", async () => {
    const HOUR = 3600_000;
    const health = async (cookie: string) => (await call("/backups/health", cookie)).json();
    expect(await health(owner)).toEqual({ notice: null });
    // A cook gets nothing about backups: not from this route, and not in what the You screen loads.
    expect((await call("/backups/health", cook)).status).toBe(403);
    expect((await call("/backups/health", manager)).status).toBe(403);
    const me = await app.request(`${BASE}/api/me`, { headers: { cookie: cook } });
    expect(me.status).toBe(200);
    expect((await me.text()).toLowerCase()).not.toContain("backup");

    // Last night's backup failed.
    const failed = { at: Date.now() - HOUR, ok: false, file: "", error: "ENOSPC: no space left on device", copies: [] };
    await withCompany(db, companyId, (s) => recordLastRun(s, failed));
    expect(await health(owner)).toEqual({ notice: "failed" });
    expect(await (await call("/backups", owner)).json()).toMatchObject({ lastRun: failed, notice: "failed", overdue: false });

    // It went well, but the copy to the NAS did not arrive.
    const copy = {
      at: Date.now() - HOUR,
      ok: true,
      file: "foodcost-auto-20261211-023000.zip",
      error: "",
      copies: [{ id: "l1", name: "NAS", ok: false }],
    };
    await withCompany(db, companyId, (s) => recordLastRun(s, copy));
    expect(await health(owner)).toEqual({ notice: "copyFailed" });

    // The last attempt is 37 hours old and there is no nightly file: overdue.
    await withCompany(db, companyId, (s) => recordLastRun(s, { ...copy, at: Date.now() - 37 * HOUR, copies: [] }));
    expect(await (await call("/backups", owner)).json()).toMatchObject({ notice: "overdue", overdue: true });
    await withCompany(db, companyId, (s) => recordLastRun(s, { ...copy, copies: [] }));
    expect(await health(owner)).toEqual({ notice: null });

    // A passphrase was set, and this server (which has no seal key) can't open it: no backup is made, and the screen is told.
    await withCompany(db, companyId, (s) =>
      s
        .insertInto("company_settings", { key: "backup.passphrase", value: "sealed-with-a-key-that-is-gone", updated_at: Date.now() })
        .execute(),
    );
    expect(await (await call("/backups", owner)).json()).toMatchObject({ encryption: "broken", notice: "broken", sealKey: false });
    expect(await health(owner)).toEqual({ notice: "broken" });
    const before = (await (await call("/backups", owner)).json()).files.length;
    const refused = await call("/backups", owner, "POST");
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toBe(
      "This business chose encrypted backups, but the passphrase can't be opened with this server's key. No backup was made. " +
        "Put the earlier FOODCOST_SEAL_KEY back, or set the passphrase again.",
    );
    expect((await (await call("/backups", owner)).json()).files).toHaveLength(before);
    // The other way out: stop encrypting (the password was typed again earlier in this session).
    const off = await call("/backups/encryption", owner, "DELETE");
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ encryption: "off" });
    expect(await (await call("/backups", owner)).json()).toMatchObject({ encryption: "off", notice: null });
    expect((await call("/backups", owner, "POST")).status).toBe(201);
  });
});

describe("audit scenarios", () => {
  const raw = (path: string, cookie: string, data: string) =>
    app.request(`${BASE}/api/kitchen${path}`, {
      method: "POST",
      headers: { cookie, origin: BASE, "content-type": "application/octet-stream", ...len(data) },
      body: data,
    });
  const ingredient = async (name: string) =>
    (await (await call("/ingredients", owner)).json()).find((i: { name: string }) => i.name === name);
  let salt: string;

  it("adds a new ingredient from an invoice, then recognises the supplier's wording on the next one", async () => {
    const csv = "Description;Qty;Unit price;Total\nGrey sea salt fine 1 kg;1;2,10;2,10\n";
    const first = await (await raw("/invoices/preview?reader=builtin&filename=salt.csv&vendorName=Metro", owner, csv)).json();
    expect(first.lines[0].match).toMatchObject({ via: "none", ingredientId: null });
    const lines = [{ name: "Sea salt", create: true, priceCents: 210, packQty: 1, packUnit: "kg", description: "Grey sea salt fine 1 kg" }];
    expect((await call("/invoices/apply", owner, "POST", { id: first.id, vendorName: "Metro", lines })).status).toBe(200);
    salt = (await ingredient("Sea salt")).id;
    const second = await (await raw("/invoices/preview?reader=builtin&filename=salt2.csv&vendorName=Metro", owner, csv)).json();
    expect(second.lines[0].match).toMatchObject({ via: "memory", ingredientId: salt, ingredient: "Sea salt" });
  });

  it("shows a price change in the history, the changes list and the alerts", async () => {
    expect((await call(`/ingredients/${salt}`, manager, "PATCH", { pack: { priceCents: 300, qty: 1, unit: "kg" } })).status).toBe(200);
    const hist = await (await call(`/ingredients/${salt}/price-history`, owner)).json();
    expect(hist.points.map((p: { priceCents: number; source: string }) => [p.priceCents, p.source])).toEqual([
      [210, "import"],
      [300, "app"],
    ]);
    const changes = await (await call("/price-changes?days=30", owner)).json();
    expect(changes.find((x: { name: string }) => x.name === "Sea salt")).toMatchObject({
      percent: 42.8571,
      from: { priceCents: 210 },
      to: { priceCents: 300 },
    });
    const alerts = await (await call("/price-alerts", owner)).json();
    expect(alerts.thresholdPercent).toBe(15);
    expect(alerts.ingredients.map((x: { name: string }) => x.name)).toContain("Sea salt");
    expect((await call(`/ingredients/${salt}/price-history`, cook)).status).toBe(403);
  });

  it("lists where an ingredient is used, with dishes only for whoever reads the menu", async () => {
    const r = await call("/recipes", owner, "POST", { name: "Brine", servings: 1, lines: [{ ingredientId: salt, qty: 20, unit: "g" }] });
    expect(r.status).toBe(201);
    const used = await (await call(`/ingredients/${salt}/used-in`, owner)).json();
    expect(used.routes.map((x: { steps: { name: string }[] }) => x.steps.map((s) => s.name))).toContainEqual(["Brine"]);
    expect((await call(`/ingredients/${salt}/used-in`, cook)).status).toBe(200);
  });

  it("sums price changes per supplier for people who read reports, never for cooks", async () => {
    expect((await call("/reports/suppliers/prices", cook)).status).toBe(403);
    expect((await call("/reports/suppliers/prices?period=7", owner)).status).toBe(400);
    const r = await (await call("/reports/suppliers/prices?period=30", manager)).json();
    expect(r.period).toBe("30");
    // Sea salt went from 2.10 (the invoice from Metro) to 3.00 in the test above: 42.8571 %.
    const metro = r.suppliers.find((v: { name: string }) => v.name === "Metro");
    expect(metro.items.find((i: { name: string }) => i.name === "Sea salt")).toMatchObject({ percent: 42.8571, changes: 1 });
    const csv = await call("/reports/suppliers/prices?period=year&format=csv&sep=semicolon", owner);
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="supplier-prices-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(await csv.text()).toMatch(/Metro;Sea salt;2,1;3;kg;42,86;1;/);
  });

  it("compares suppliers for people who read reports and for whoever imports invoices, never for cooks", async () => {
    expect((await call("/reports/suppliers/compare", cook)).status).toBe(403);
    const r = await (await call("/reports/suppliers/compare?all=1", manager)).json();
    expect(Array.isArray(r.groups)).toBe(true);
    // The Metro invoice above priced sea salt at 2.10 a kg.
    const salt = r.data.find((x: { ingredient: string }) => x.ingredient === "Sea salt");
    expect(salt.suppliers[0]).toMatchObject({ vendorName: "Metro", unitCents: 210 });
    const csv = await call("/reports/suppliers/compare?all=1&format=csv&sep=semicolon", owner);
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="supplier-comparison-/);
    expect(await csv.text()).toMatch(/Invoices;Sea salt;Metro;Sea salt;2,1;kg;no;0/);
  });

  it("lets whoever edits prices say that two ingredients are the same product", async () => {
    const make = async (name: string, priceCents: number) =>
      (await (await call("/ingredients", owner, "POST", { name, pack: { priceCents, qty: 1, unit: "kg" } })).json()).id as string;
    const a = await make("Capers jar", 1200);
    const b = await make("Capers tub", 1000);
    expect((await call("/groups", cook)).status).toBe(403);
    expect((await call("/groups", cook, "POST", { name: "Capers, any", ingredientIds: [a, b] })).status).toBe(403);
    expect((await call("/groups", manager, "POST", { name: "Capers, any", ingredientIds: [a] })).status).toBe(400);
    expect((await call("/groups", manager, "POST", { name: "Capers, any", ingredientIds: [a, b] })).status).toBe(201);
    const groups = await (await call("/groups", manager)).json();
    expect(groups.find((g: { name: string }) => g.name === "Capers, any")).toMatchObject({ defaultIngredientId: a });
    const groupOf = async (id: string) =>
      (await (await call("/ingredients", manager)).json()).find((i: { id: string }) => i.id === id).groupId;
    expect(await groupOf(b)).toBeTruthy();
    // Taken out again on the ingredient itself.
    expect((await call(`/ingredients/${b}`, manager, "PATCH", { groupId: null })).status).toBe(200);
    expect(await groupOf(b)).toBeNull();
  });

  it("keeps a supplier's delivery conditions, and tells a draft order how far it is from them, never to a cook", async () => {
    const made = await call("/vendors", manager, "POST", {
      name: "Terms & Co",
      minOrderCents: 5000,
      freeDeliveryCents: 15000,
      deliveryCostCents: 1500,
      deliveryDays: ["thu", "mon"],
      orderDeadline: "the day before, 14:00",
      paymentDays: 30,
    });
    expect(made.status).toBe(201);
    const vendorId = (await made.json()).id as string;
    expect((await call("/vendors", manager, "POST", { name: "Wrong", deliveryDays: ["someday"] })).status).toBe(400);
    expect((await call(`/vendors/${vendorId}`, manager, "PATCH", { paymentDays: 400 })).status).toBe(400);
    const listed = (await (await call("/vendors", manager)).json()).find((v: { id: string }) => v.id === vendorId);
    expect(listed.conditions).toEqual({
      minOrderCents: 5000,
      deliveryCostCents: 1500,
      freeDeliveryCents: 15000,
      deliveryDays: ["mon", "thu"],
      orderDeadline: "the day before, 14:00",
      orderDaysBefore: null,
      orderByTime: null,
      paymentDays: 30,
    });
    // The deadline in numbers: a day before delivery, until 14:00. A time that is none is refused.
    expect((await call(`/vendors/${vendorId}`, manager, "PATCH", { orderByTime: "25:00" })).status).toBe(400);
    expect((await call(`/vendors/${vendorId}`, manager, "PATCH", { orderDaysBefore: 15 })).status).toBe(400);
    expect(
      (await call(`/vendors/${vendorId}`, manager, "PATCH", { orderDaysBefore: 1, orderByTime: "14:00", orderDeadline: null })).status,
    ).toBeLessThan(300);
    const numbered = (await (await call("/vendors", manager)).json()).find((v: { id: string }) => v.id === vendorId);
    expect(numbered.conditions).toMatchObject({ orderDeadline: null, orderDaysBefore: 1, orderByTime: "14:00" });
    const make = async (name: string, priceCents: number, shelfLifeDays: number | null) =>
      (
        await (
          await call("/ingredients", owner, "POST", { name, vendorId, shelfLifeDays, pack: { priceCents, qty: 1, unit: "kg" } })
        ).json()
      ).id as string;
    const truffle = await make("Truffle oil", 4000, null);
    await make("Dried beans", 700, 540);
    expect((await call("/ingredients", owner, "POST", { name: "Bad keeper", shelfLifeDays: 0 })).status).toBe(400);
    // One pack at 40.00: 10.00 under the minimum of 50.00, 110.00 from free delivery at 150.00; beans keep 540 days.
    const order = await (await call("/stock/orders", manager, "POST", { vendorId, lines: [{ ingredientId: truffle, packs: 1 }] })).json();
    expect(order.advice).toMatchObject({ totalCents: 4000, underMinimumCents: 1000, toFreeDeliveryCents: 11000 });
    expect(order.advice.topUps).toMatchObject([{ name: "Dried beans", reason: "keeps", shelfLifeDays: 540, packPriceCents: 700 }]);
    // A cook reads orders without prices, so without the advice, which is all amounts.
    const forCook = await (await call(`/stock/orders/${order.id}`, cook)).json();
    expect(forCook.advice).toBeUndefined();
    expect(JSON.stringify(forCook)).not.toMatch(/Cents/);
  });

  it("adds up what was bought per supplier for report readers, and keeps a supplier's papers until someone removes one with their password", async () => {
    expect((await call("/reports/suppliers/overview", cook)).status).toBe(403);
    expect((await call("/reports/suppliers/overview?period=week", manager)).status).toBe(400);
    const o = await (await call("/reports/suppliers/overview?period=30", manager)).json();
    // The two Metro invoices above: flour 69.00 and salt 2.00, then sea salt 2.10.
    const metro = o.suppliers.find((x: { name: string }) => x.name === "Metro");
    expect(metro.spend).toMatchObject({ invoices: 2, goodsCents: 7310, chargesCents: 0 });
    const csv = await call("/reports/suppliers/overview?period=30&format=csv&sep=semicolon", owner);
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="supplier-overview-/);
    expect(await csv.text()).toMatch(/Metro;2;73,1;0;/);

    const vendorId = (await (await call("/vendors", manager)).json()).find((v: { name: string }) => v.name === "Metro").id as string;
    const pdf = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n";
    expect((await raw(`/vendors/${vendorId}/papers?kind=delivery_note&filename=note.pdf`, cook, pdf)).status).toBe(403);
    expect((await raw(`/vendors/${vendorId}/papers?kind=letter&filename=note.pdf`, manager, pdf)).status).toBe(400);
    expect((await raw(`/vendors/${vendorId}/papers?kind=other&filename=x.bin`, manager, "\u0001\u0002 not a file")).status).toBe(400);
    const made = await raw(
      `/vendors/${vendorId}/papers?kind=delivery_note&filename=note.pdf&date=2026-12-12&note=two%20short`,
      manager,
      pdf,
    );
    expect(made.status).toBe(201);
    const { id } = await made.json();
    expect((await call(`/vendors/${vendorId}/papers`, cook)).status).toBe(403);
    expect(await (await call(`/vendors/${vendorId}/papers`, manager)).json()).toMatchObject([
      { id, kind: "delivery_note", filename: "note.pdf", mime: "application/pdf", date: "2026-12-12", note: "two short" },
    ]);
    const file = await call(`/vendor-papers/${id}/file`, manager);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="note.pdf"');
    expect(await file.text()).toBe(pdf);
    expect((await call(`/vendor-papers/${id}/file`, cook)).status).toBe(403);
    // Removing asks for the password again.
    expect((await call(`/vendor-papers/${id}`, cook, "DELETE")).status).toBe(403);
    const asked = await call(`/vendor-papers/${id}`, manager, "DELETE");
    expect(asked.status).toBe(403);
    expect(await asked.json()).toMatchObject({ reauth: true });
    expect((await call("/confirm-password", manager, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await call(`/vendor-papers/${id}`, manager, "DELETE")).status).toBe(200);
    expect((await call(`/vendor-papers/${id}/file`, manager)).status).toBe(404);
    expect(await (await call(`/vendors/${vendorId}/papers`, manager)).json()).toEqual([]);
  });

  it("restores item by item: merge keeps what you choose, replace also removes what the backup lacks", async () => {
    const file = await (await call("/backups", owner, "POST")).json();
    const flour = await ingredient("Flour");
    const flourBefore = flour.pack.priceCents;
    await call(`/ingredients/${flour.id}`, owner, "PATCH", { pack: { priceCents: 4000, qty: 25, unit: "kg" } });
    await call(`/ingredients/${salt}`, owner, "PATCH", { pack: { priceCents: 350, qty: 1, unit: "kg" } });
    expect((await call("/ingredients", owner, "POST", { name: "Paprika" })).status).toBe(201);

    const cmp = await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json();
    expect(cmp.conflicts.map((x: { name: string }) => x.name).sort()).toEqual(["Flour", "Sea salt"]);
    expect(cmp.onlyHere).toEqual({ ingredient: 1 });
    const flourUnit = cmp.conflicts.find((x: { name: string }) => x.name === "Flour").id;
    const merged = await (
      await call("/backups/restore", owner, "POST", {
        id: cmp.id,
        mode: "merge",
        defaultChoice: "backup",
        choices: { [flourUnit]: "current" },
      })
    ).json();
    expect(merged).toMatchObject({ mode: "merge", replaced: { ingredient: 1 }, removed: {} });
    expect((await ingredient("Flour")).pack.priceCents).toBe(4000);
    expect((await ingredient("Sea salt")).pack.priceCents).toBe(300);
    expect(await ingredient("Paprika")).toBeTruthy();

    const again = await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json();
    const replaced = await (
      await call("/backups/restore", owner, "POST", { id: again.id, mode: "replace", defaultChoice: "backup" })
    ).json();
    expect(replaced).toMatchObject({ mode: "replace", replaced: { ingredient: 1 }, removed: { ingredient: 1 } });
    expect((await ingredient("Flour")).pack.priceCents).toBe(flourBefore);
    expect(await ingredient("Paprika")).toBeUndefined();
  });

  it("restores only the chosen parts of a backup, and offers only the parts a file holds", async () => {
    type Cmp = {
      id: string;
      info: { parts: string[] | null };
      choose: { id: string; needs: string[] }[];
      chosen: string[] | null;
      onlyHere: Record<string, number>;
    };
    const json = async <T>(r: Promise<Response> | Response) => (await r).json() as Promise<T>;
    const whole = await json<{ name: string }>(call("/backups", owner, "POST"));
    // Since the backup: one more ingredient and one more recipe.
    expect((await call("/ingredients", owner, "POST", { name: "Nutmeg" })).status).toBe(201);
    const soup = await json<{ id: string }>(call("/recipes", owner, "POST", { name: "Night soup", servings: 2, lines: [] }));
    const cmp = await json<Cmp>(call(`/backups/files/${whole.name}/compare`, owner, "POST", {}));
    expect(cmp.info.parts).toBeNull();
    expect(cmp.chosen).toBeNull();
    expect(cmp.choose.map((p) => p.id)).toEqual([
      "inventory",
      "stock",
      "recipes",
      "menu",
      "production",
      "shifts",
      "tasks",
      "books",
      "loyalty",
      "rental",
    ]);
    expect(cmp.onlyHere).toEqual({ ingredient: 1, recipe: 1 });

    for (const parts of [["accounts"], []])
      expect((await call("/backups/restore/parts", owner, "POST", { id: cmp.id, parts })).status).toBe(400);
    expect((await call("/backups/restore/parts", owner, "POST", { id: "nothing", parts: ["inventory"] })).status).toBe(410);
    expect((await call("/backups/restore/parts", cook, "POST", { id: cmp.id, parts: ["inventory"] })).status).toBe(403);
    // Stock brings inventory along; the recipe that is only here is no longer the comparison's business.
    const stock = await json<Cmp>(call("/backups/restore/parts", owner, "POST", { id: cmp.id, parts: ["stock"] }));
    expect(stock).toMatchObject({ id: cmp.id, chosen: ["inventory", "stock"], onlyHere: { ingredient: 1 } });
    expect(stock.info.parts).toBeNull();
    const inventory = await json<Cmp>(call("/backups/restore/parts", owner, "POST", { id: cmp.id, parts: ["inventory"] }));
    expect(inventory.chosen).toEqual(["inventory"]);
    expect(inventory.onlyHere).toEqual({ ingredient: 1 });

    expect((await call("/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
    const done = await json<{ removed: Record<string, number>; parts: string[] }>(
      call("/backups/restore", owner, "POST", { id: cmp.id, mode: "replace", defaultChoice: "backup" }),
    );
    // "Replace everything" for the inventory alone: the new ingredient goes, the new recipe stays.
    expect(done).toMatchObject({ removed: { ingredient: 1 }, parts: ["inventory"] });
    expect(JSON.stringify(await json(call("/ingredients", owner)))).not.toContain("Nutmeg");
    expect(JSON.stringify(await json(call("/recipes", owner)))).toContain("Night soup");

    // All the parts there are is the whole file again.
    const again = await json<Cmp>(call(`/backups/files/${whole.name}/compare`, owner, "POST", {}));
    const all = await json<Cmp>(
      call("/backups/restore/parts", owner, "POST", {
        id: again.id,
        parts: ["stock", "menu", "production", "tasks", "books", "loyalty", "rental"],
      }),
    );
    expect(all.chosen).toBeNull();
    expect(all.onlyHere).toEqual({ recipe: 1 });

    // A file of parts offers its own parts and no others.
    const part = await json<{ name: string }>(call("/backups", owner, "POST", { parts: ["recipes"] }));
    const opened = await json<Cmp>(call(`/backups/files/${part.name}/compare`, owner, "POST", {}));
    expect(opened.info.parts).toEqual(["inventory", "recipes"]);
    expect(opened.choose.map((p) => p.id)).toEqual(["inventory", "recipes"]);
    expect(opened.chosen).toBeNull();
    const refused = await call("/backups/restore/parts", owner, "POST", { id: opened.id, parts: ["shifts"] });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toMatch(/does not hold that part/);
    expect((await json<Cmp>(call("/backups/restore/parts", owner, "POST", { id: opened.id, parts: ["recipes"] }))).chosen).toBeNull();
    expect((await json<Cmp>(call("/backups/restore/parts", owner, "POST", { id: opened.id, parts: ["inventory"] }))).chosen).toEqual([
      "inventory",
    ]);

    expect((await call(`/recipes/${soup.id}`, owner, "DELETE")).status).toBe(200);
    for (const name of [whole.name, part.name]) expect((await call(`/backups/files/${name}`, owner, "DELETE")).status).toBe(200);
  });

  it("refuses a comparison from another company or one older than 30 minutes with 410", async () => {
    const file = (await (await call("/backups", owner)).json()).files[0];
    const cmp = await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json();
    const other = await auth.api.createOrganization({
      headers: new Headers({ cookie: owner }),
      body: { name: "Cafe", slug: "cafe", country: "BE", currency: "EUR" },
    });
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie: owner }), body: { organizationId: other!.id } });
    const wrong = await call("/backups/restore", owner, "POST", { id: cmp.id, defaultChoice: "backup" });
    expect(wrong.status).toBe(410);
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie: owner }), body: { organizationId: companyId } });

    const fresh = await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
    try {
      expect((await call("/backups/restore", owner, "POST", { id: fresh.id, defaultChoice: "backup" })).status).toBe(410);
    } finally {
      clock.mockRestore();
    }
  });

  it("asks for a passphrase for the safety copy when the saved one can't be opened, and keeps the comparison until it has one", async () => {
    const file = (await (await call("/backups", owner)).json()).files[0];
    // A passphrase this server can't open: it has no seal key.
    const setting = (value: string | null) =>
      withCompany(db, companyId, async (s) => {
        await s.deleteFrom("company_settings").where("key", "=", "backup.passphrase").execute();
        if (value) await s.insertInto("company_settings", { key: "backup.passphrase", value, updated_at: Date.now() }).execute();
      });
    await setting("sealed with a key that is gone");
    try {
      expect((await (await call("/backups", owner)).json()).encryption).toBe("broken");
      const cmp = await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json();
      expect(cmp.needsPassphrase).toBe(true);
      for (const passphrase of [undefined, "", "short"]) {
        const asked = await call("/backups/restore", owner, "POST", { id: cmp.id, defaultChoice: "backup", passphrase });
        expect(asked.status).toBe(400);
        expect(await asked.json()).toEqual({
          error: "Type the passphrase to encrypt the safety copy with (at least 8 characters).",
          field: "passphrase",
        });
      }
      const before = (await (await call("/backups", owner)).json()).files.length;
      // With one typed the restore starts: the safety copy is made, encrypted, and the comparison is used up.
      const done = await call("/backups/restore", owner, "POST", { id: cmp.id, defaultChoice: "backup", passphrase: "long enough" });
      expect((await done.json()).error ?? "").not.toMatch(/passphrase/i);
      const files: { kind: string; encrypted: boolean }[] = (await (await call("/backups", owner)).json()).files;
      expect(files.length).toBe(before + 1);
      expect(files.filter((f) => f.kind === "pre-restore" && f.encrypted)).toHaveLength(1);
      expect((await call("/backups/restore", owner, "POST", { id: cmp.id, passphrase: "long enough" })).status).toBe(410);
    } finally {
      await setting(null);
    }
    expect((await (await call("/backups", owner)).json()).encryption).toBe("off");
    expect((await (await call(`/backups/files/${file.name}/compare`, owner, "POST", {})).json()).needsPassphrase).toBe(false);
  });

  it("lets only roles with HR rights undo a save that changed staff", async () => {
    const batchId = crypto.randomUUID();
    await withCompany(db, companyId, (s) =>
      createRow(
        s,
        { userId: null, source: "app", batchId },
        "staff",
        {
          id: crypto.randomUUID(),
          user_id: null,
          display_name: "Ana",
          legal_name: null,
          email: null,
          phone: null,
          birth_date: null,
          nationality: null,
          national_number_sealed: null,
          iban_sealed: null,
          address_sealed: null,
          archived_at: null,
          created_at: 1,
        },
        "Staff Ana",
      ),
    );
    const refused = await call(`/history/${batchId}/undo`, manager, "POST");
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toMatch(/staff/);
    expect((await call(`/history/${batchId}/undo`, owner, "POST")).status).toBe(200);
  });

  it("serves a stored file as a picture only when it is one", async () => {
    const id = crypto.randomUUID();
    await withCompany(db, companyId, (s) =>
      s
        .insertInto("images", {
          id,
          mime: "text/html",
          size: 20,
          data: new TextEncoder().encode("<script>x()</script>"),
          created_by: null,
          created_at: Date.now(),
        })
        .execute(),
    );
    const got = await call(`/images/${id}`, owner);
    expect(got.headers.get("content-type")).toBe("application/octet-stream");
    expect(got.headers.get("content-disposition")).toBe("attachment");
  });

  it("opens one backup at a time on the server", async () => {
    // An encrypted file takes a moment to try (scrypt), long enough for a second upload to arrive meanwhile.
    const { encryptBackup } = await import("@foodcost/backup");
    const locked = new Uint8Array(await encryptBackup(Buffer.from("not really a backup"), "the right passphrase"));
    // Without a size the upload is refused before anything is read.
    const chunked = new ReadableStream({
      start(ctl) {
        ctl.enqueue(new Uint8Array(10));
        ctl.close();
      },
    });
    const noSize = await app.request(`${BASE}/api/kitchen/backups/upload`, {
      method: "PUT",
      headers: { cookie: owner, origin: BASE },
      body: chunked,
      duplex: "half",
    } as RequestInit);
    expect(noSize.status).toBe(411);
    const put = () =>
      app.request(`${BASE}/api/kitchen/backups/upload`, {
        method: "PUT",
        headers: { cookie: owner, origin: BASE, "x-passphrase": "wrong", ...len(locked) },
        body: locked,
      });
    const codes = (await Promise.all([put(), put()])).map((r) => r.status).sort();
    expect(codes).toEqual([422, 429]);
    expect((await put()).status).toBe(422);
  });

  it("keeps a security log of sign-ins, refusals, restores and password checks for owners and admins", async () => {
    // A refused undo and a refused action by role are logged too.
    expect((await call("/security-log", cook)).status).toBe(403);
    const res = await call("/security-log", owner);
    expect(res.status).toBe(200);
    const kinds = (await res.json()).map((e: { kind: string }) => e.kind);
    for (const k of [
      "password_confirm.failed",
      "password_confirm.ok",
      "backup.downloaded",
      "backup.restored",
      "access.refused",
      "undo.refused",
    ])
      expect(kinds).toContain(k);
  });

  it("signs people out once a session is older than the limit", async () => {
    const o = await auth.api.signInEmail({ body: { email: "manager@example.com", password: PASSWORD }, returnHeaders: true });
    const cookie = cookies(o.headers);
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie }), body: { organizationId: companyId } });
    expect((await call("/recipes", cookie)).status).toBe(200);
    const fifteenDays = new Date(Date.now() - 15 * 86_400_000);
    const token = cookie.match(/session_token=([^.;]+)/)![1]!;
    await db.kysely
      .updateTable("sessions" as never)
      .set({ createdAt: db.kind === "sqlite" ? fifteenDays.toISOString() : fifteenDays } as never)
      .where("token" as never, "=", decodeURIComponent(token) as never)
      .execute();
    const out = await call("/recipes", cookie);
    expect(out.status).toBe(401);
    expect((await out.json()).error).toMatch(/more than 14 days ago/);
    expect((await call("/recipes", cookie)).status).toBe(401);
  });
});

describe("inventory app API", () => {
  it("runs a stocktake from a phone: late counts sent together, value only for those who see costs", async () => {
    const rice = (
      await (await call("/ingredients", owner, "POST", { name: "Rice", pack: { priceCents: 1000, qty: 5, unit: "kg" } })).json()
    ).id;
    const locationId = (await (await call("/stock/locations", owner, "POST", { name: "Dry store" })).json()).id;
    const item = await call("/stock/items", owner, "POST", {
      ingredientId: rice,
      unit: "kg",
      packName: "sack",
      packSize: 5,
      locationIds: [locationId],
    });
    expect(item.status).toBe(201);
    const itemId = (await item.json()).id;

    const start = await call("/stocktakes", cook, "POST", { note: "Monday" });
    expect(start.status).toBe(201);
    const id = (await start.json()).stocktake.id;
    expect((await call("/stocktakes", manager, "POST", {})).status).toBe(200);
    expect((await (await call("/stocktakes", cook)).json()).open.id).toBe(id);

    // Counted in the cellar a minute ago: 2 sacks + 1.5 kg, sent twice; one count is for an item that isn't kept.
    const eventId = crypto.randomUUID();
    const late = { itemId, locationId, packs: 2, qty: 1.5, at: Date.now() - 60_000, stocktakeId: id, eventId };
    const sent = await call("/stock/counts", cook, "POST", {
      counts: [late, late, { itemId: "gone", locationId, qty: 1, eventId: crypto.randomUUID() }],
    });
    expect(sent.status).toBe(200);
    const { results } = await sent.json();
    expect(results.map((r: { ok: boolean; duplicate?: boolean; qty?: number }) => [r.ok, r.duplicate ?? false, r.qty ?? null])).toEqual([
      [true, false, 11.5],
      [true, true, 11.5],
      [false, false, null],
    ]);
    expect(results[2].error).toMatch(/no longer kept/);
    const old = await call("/stock/count", cook, "PUT", { itemId, locationId, qty: 1, at: Date.now() - 8 * 86_400_000 });
    expect(old.status).toBe(400);
    expect((await old.json()).field).toBe("at");

    const cookView = await (await call(`/stocktakes/${id}`, cook)).json();
    expect(cookView.items[0]).toMatchObject({ name: "Rice", expected: 0, found: 11.5, difference: 11.5 });
    expect(JSON.stringify(cookView)).not.toMatch(/cents/i);
    expect(JSON.stringify(await (await call("/stock", cook)).json())).not.toMatch(/cents/i);
    const ownerView = await (await call(`/stocktakes/${id}`, owner)).json();
    expect(ownerView.items[0]).toMatchObject({ foundCents: 2300, differenceCents: 2300 });

    expect((await call(`/stocktakes/${id}/cancel`, cook, "POST")).status).toBe(403);
    const done = await call(`/stocktakes/${id}/finish`, cook, "POST");
    expect(done.status).toBe(200);
    expect((await done.json()).status).toBe("finished");
    expect((await call(`/stocktakes/${id}/finish`, cook, "POST")).status).toBe(400);
  });

  it("lets owners choose how long saves are kept and the time zone; everyone may read them", async () => {
    // Nothing chosen: what the server was started with (12 months unless HISTORY_KEEP_MONTHS says otherwise).
    expect(await (await call("/options", cook)).json()).toEqual({
      historyKeepMonths: 12,
      timeZone: "Europe/Brussels",
      vatNumber: "",
      numberFormat: "",
      allergenDisplay: false,
      lookAheadDays: 7,
    });
    expect((await call("/options", cook, "PUT", { historyKeepMonths: 1 })).status).toBe(403);
    // The days planned production looks ahead: a whole number from 1 to 30.
    expect((await call("/options", cook, "PUT", { lookAheadDays: 14 })).status).toBe(403);
    expect((await call("/options", owner, "PUT", { lookAheadDays: 31 })).status).toBe(400);
    expect((await (await call("/options", owner, "PUT", { lookAheadDays: 14 })).json()).lookAheadDays).toBe(14);
    expect((await (await call("/options", owner, "PUT", { lookAheadDays: 7 })).json()).lookAheadDays).toBe(7);
    expect((await call("/options", owner, "PUT", { historyKeepMonths: "1" })).status).toBe(400);
    const bad = await call("/options", owner, "PUT", { timeZone: "Brussels" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "timeZone" });
    expect(await (await call("/options", owner, "PUT", { historyKeepMonths: 24 })).json()).toEqual({
      historyKeepMonths: 24,
      timeZone: "Europe/Brussels",
      vatNumber: "",
      numberFormat: "",
      allergenDisplay: false,
      lookAheadDays: 7,
    });
    // Only what is named changes.
    expect(await (await call("/options", owner, "PUT", { timeZone: "Europe/Amsterdam" })).json()).toEqual({
      historyKeepMonths: 24,
      timeZone: "Europe/Amsterdam",
      vatNumber: "",
      numberFormat: "",
      allergenDisplay: false,
      lookAheadDays: 7,
    });
    expect(await (await call("/options", cook)).json()).toEqual({
      historyKeepMonths: 24,
      timeZone: "Europe/Amsterdam",
      vatNumber: "",
      numberFormat: "",
      allergenDisplay: false,
      lookAheadDays: 7,
    });
    // How prices are written: a choice from the list, kept per business, handed to every app with the person's details.
    const wrong = await call("/options", owner, "PUT", { numberFormat: "de" });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ field: "numberFormat" });
    expect((await call("/options", cook, "PUT", { numberFormat: "nl" })).status).toBe(403);
    expect((await (await call("/options", owner, "PUT", { numberFormat: "nl" })).json()).numberFormat).toBe("nl");
    expect((await (await app.request(`${BASE}/api/me`, { headers: { cookie: cook } })).json()).activeCompany.numberFormat).toBe("nl");
    expect((await (await call("/options", owner, "PUT", { numberFormat: "" })).json()).numberFormat).toBe("");
    expect((await (await app.request(`${BASE}/api/me`, { headers: { cookie: cook } })).json()).activeCompany.numberFormat).toBe("");
    // Shortening or lengthening the history is written to the security log.
    const logged = await db.kysely.selectFrom("security_events").select("detail").where("kind", "=", "options.history_keep").execute();
    expect(logged.map((l) => (typeof l.detail === "string" ? JSON.parse(l.detail) : l.detail))).toEqual([{ from: 12, to: 24 }]);
    await call("/options", owner, "PUT", { historyKeepMonths: 12, timeZone: "Europe/Brussels" });
  });

  it("keeps the VAT number of the business, checked, and changes nothing for a wrong one", async () => {
    expect((await call("/options", cook, "PUT", { vatNumber: "BE 0123.456.749" })).status).toBe(403);
    // A typing mistake (the check digits don't fit), next to a good value for something else: nothing is saved.
    const wrong = await call("/options", owner, "PUT", { vatNumber: "BE 0123.456.789", historyKeepMonths: 6 });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ field: "vatNumber" });
    expect((await call("/options", owner, "PUT", { vatNumber: 123456749 })).status).toBe(400);
    expect(await (await call("/options", owner)).json()).toMatchObject({ historyKeepMonths: 12, vatNumber: "" });
    // Typed loosely, kept tight, shown as people write it; everyone may read it.
    const saved = await (await call("/options", owner, "PUT", { vatNumber: "be0123 456 749" })).json();
    expect(saved).toMatchObject({ vatNumber: "BE 0123.456.749", historyKeepMonths: 12 });
    const kept = await db.kysely.selectFrom("companies").select("vat_number").where("vat_number", "is not", null).execute();
    expect(kept).toEqual([{ vat_number: "BE0123456749" }]);
    expect((await (await call("/options", cook)).json()).vatNumber).toBe("BE 0123.456.749");
    // Another option saved leaves it alone; nothing typed takes it away.
    expect((await (await call("/options", owner, "PUT", { historyKeepMonths: 12 })).json()).vatNumber).toBe("BE 0123.456.749");
    expect((await (await call("/options", owner, "PUT", { vatNumber: "" })).json()).vatNumber).toBe("");
    const logged = await db.kysely.selectFrom("security_events").select("detail").where("kind", "=", "options.vat_number").execute();
    expect(logged.map((l) => (typeof l.detail === "string" ? JSON.parse(l.detail) : l.detail))).toEqual([{ set: true }, { set: false }]);
  });

  it("lets owners choose how many nightly backups stay on the server", async () => {
    expect((await (await call("/backups", owner)).json()).schedule.keep).toBe(3); // the server's BACKUP_KEEP in this test
    expect((await call("/backups/keep", cook, "PUT", { keep: 7 })).status).toBe(403);
    expect((await call("/backups/keep", owner, "PUT", { keep: 0 })).status).toBe(400);
    expect(await (await call("/backups/keep", owner, "PUT", { keep: 7 })).json()).toEqual({ keep: 7 });
    expect((await (await call("/backups", owner)).json()).schedule.keep).toBe(7);
  });

  it("lets the owner turn the inventory app off", async () => {
    expect(await (await call("/apps", cook)).json()).toEqual({
      kitchen: true,
      inventory: true,
      shifts: false,
      tasks: false,
      dimona: true,
      stock: true,
      screens: true,
      accounting: false,
      floor: true,
      quotes: false,
      requests: false,
      mealplan: false,
      foodsafety: true,
      online: false,
      templates: false,
      loyalty: true,
      till: true,
    });
    expect((await call("/apps", cook, "PUT", { inventory: false })).status).toBe(403);
    expect((await call("/apps", owner, "PUT", { inventory: "no" })).status).toBe(400);
    expect(await (await call("/apps", owner, "PUT", { inventory: false })).json()).toEqual({
      kitchen: true,
      inventory: false,
      shifts: false,
      tasks: false,
      dimona: true,
      stock: true,
      screens: true,
      accounting: false,
      floor: true,
      quotes: false,
      requests: false,
      mealplan: false,
      foodsafety: true,
      online: false,
      templates: false,
      loyalty: true,
      till: true,
    });
    expect(await (await call("/apps", cook)).json()).toEqual({
      kitchen: true,
      inventory: false,
      shifts: false,
      tasks: false,
      dimona: true,
      stock: true,
      screens: true,
      accounting: false,
      floor: true,
      quotes: false,
      requests: false,
      mealplan: false,
      foodsafety: true,
      online: false,
      templates: false,
      loyalty: true,
      till: true,
    });
    await call("/apps", owner, "PUT", { inventory: true });
  });

  it("keeps supplies out of the recipe editor", async () => {
    const cups = (await (await call("/ingredients", owner, "POST", { name: "Paper cups", kind: "supply" })).json()).id;
    const list = await (await call("/ingredients", cook)).json();
    expect(list.find((i: { id: string }) => i.id === cups).kind).toBe("supply");
    const r = await call("/recipes", owner, "POST", {
      name: "Coffee to go",
      servings: 1,
      lines: [{ ingredientId: cups, qty: 1, unit: "each" }],
    });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/supply/);
  });

  it("moves stock, throws it away with a reason and shows an item's history with names", async () => {
    const lemons = (await (await call("/ingredients", owner, "POST", { name: "Lemons" })).json()).id;
    const fridge = (await (await call("/stock/locations", owner, "POST", { name: "Bar fridge" })).json()).id;
    const crate = (await (await call("/stock/locations", owner, "POST", { name: "Crate room" })).json()).id;
    const itemId = (await (await call("/stock/items", owner, "POST", { ingredientId: lemons, unit: "each", locationIds: [crate] })).json())
      .id;
    await call("/stock/count", cook, "PUT", { itemId, locationId: crate, qty: 40 });
    const moved = await call("/stock/moved", cook, "POST", { itemId, fromLocationId: crate, toLocationId: fridge, qty: 12 });
    expect(moved.status).toBe(201);
    const tooMany = await call("/stock/moved", cook, "POST", { itemId, fromLocationId: crate, toLocationId: fridge, qty: 30 });
    expect([tooMany.status, (await tooMany.json()).field]).toEqual([400, "qty"]);
    expect(await (await call("/stock/waste-reasons", cook)).json()).toContain("Spoiled");
    expect((await call("/stock/waste-reasons", cook, "PUT", { reasons: ["Mouldy"] })).status).toBe(403);
    expect(await (await call("/stock/waste-reasons", manager, "PUT", { reasons: ["Mouldy", "Other"] })).json()).toEqual([
      "Mouldy",
      "Other",
    ]);
    const wasted = await call("/stock/used", cook, "POST", {
      kind: "wasted",
      ingredientId: lemons,
      qty: 2,
      unit: "each",
      locationId: fridge,
      reason: "Mouldy",
    });
    expect(wasted.status).toBe(201);
    const history = await (await call(`/stock/items/${itemId}/history`, cook)).json();
    expect(history.map((h: { kind: string; by: string }) => [h.kind, h.by])).toEqual([
      ["wasted", "Cook"],
      ["moved", "Cook"],
      ["counted", "Cook"],
    ]);
    expect(history[0]).toMatchObject({ reason: "Mouldy", changes: [{ locationId: fridge, qty: -2 }] });
    expect(JSON.stringify(history)).not.toMatch(/cents/i);
  });

  it("records a movement sent again with the same id once: moves, deliveries, waste and order receiving", async () => {
    const make = async (name: string) => (await (await call("/ingredients", owner, "POST", { name })).json()).id as string;
    const shelf = (await (await call("/stock/locations", owner, "POST", { name: "Repeat shelf" })).json()).id as string;
    const bench = (await (await call("/stock/locations", owner, "POST", { name: "Repeat bench" })).json()).id as string;
    const track = async (ingredientId: string) =>
      (await (await call("/stock/items", owner, "POST", { ingredientId, unit: "kg", locationIds: [shelf, bench] })).json()).id as string;
    const levels = async (itemId: string) =>
      (await (await call("/stock", cook)).json()).items.find((i: { id: string }) => i.id === itemId).levels as Record<string, number>;

    // Moving 3 of 10, the same body twice: 7 left.
    const peas = await make("Repeat peas");
    const peasItem = await track(peas);
    await call("/stock/count", cook, "PUT", { itemId: peasItem, locationId: shelf, qty: 10 });
    const move = { itemId: peasItem, fromLocationId: shelf, toLocationId: bench, qty: 3, eventId: crypto.randomUUID() };
    expect((await call("/stock/moved", cook, "POST", move)).status).toBe(201);
    expect((await call("/stock/moved", cook, "POST", move)).status).toBeLessThan(300);
    expect(await levels(peasItem)).toMatchObject({ [shelf]: 7, [bench]: 3 });

    // A delivery and a waste, each twice.
    const received = { kind: "received", ingredientId: peas, qty: 5, unit: "kg", locationId: shelf, eventId: crypto.randomUUID() };
    for (let i = 0; i < 2; i++) expect((await call("/stock/used", cook, "POST", received)).status).toBeLessThan(300);
    expect((await levels(peasItem))[shelf]).toBe(12);
    const wasted = {
      kind: "wasted",
      ingredientId: peas,
      qty: 2,
      unit: "kg",
      locationId: shelf,
      reason: "Mouldy",
      eventId: crypto.randomUUID(),
    };
    for (let i = 0; i < 2; i++) expect((await call("/stock/used", cook, "POST", wasted)).status).toBeLessThan(300);
    expect((await levels(peasItem))[shelf]).toBe(10);

    // An order received twice with the same receipt id adds its packs once.
    const beans = await make("Repeat beans");
    const beansItem = await track(beans);
    const order = await (
      await call("/stock/orders", owner, "POST", {
        lines: [{ ingredientId: beans, packs: 4, packQty: 1, packUnit: "kg" }],
      })
    ).json();
    const lineId = order.lines[0].id as string;
    expect((await call(`/stock/orders/${order.id}/ordered`, owner, "POST", {})).status).toBeLessThan(300);
    const receipt = { lines: [{ lineId, packs: 2 }], receiptId: crypto.randomUUID() };
    const first = await (await call(`/stock/orders/${order.id}/receive`, cook, "POST", receipt)).json();
    const again = await (await call(`/stock/orders/${order.id}/receive`, cook, "POST", receipt)).json();
    expect([first.duplicate, again.duplicate]).toEqual([false, true]);
    expect(Object.values(await levels(beansItem)).reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("counts an open bottle by its share and shows the drinks left, marked as a guess", async () => {
    const gin = (await (await call("/ingredients", owner, "POST", { name: "Open-bottle gin" })).json()).id as string;
    const place = (await (await call("/stock/locations", owner, "POST", { name: "Spirits shelf" })).json()).id as string;
    const made = await call("/stock/items", owner, "POST", {
      ingredientId: gin,
      unit: "cl",
      locationIds: [place],
      packName: "bottle",
      packSize: 70,
      servingSize: 4,
      lossPercent: 0,
    });
    expect(made.status).toBe(201);
    const item = (await made.json()).id as string;
    const counted = await call("/stock/count", cook, "PUT", { itemId: item, locationId: place, packs: 1, open: 0.5 });
    expect([counted.status, (await counted.json()).estimated]).toEqual([200, true]);
    const row = (await (await call("/stock", cook)).json()).items.find((i: { id: string }) => i.id === item);
    expect([row.total, row.drinks, row.estimatedIn]).toEqual([105, 26, [place]]);
    const refused = await call("/stock/count", cook, "PUT", { itemId: item, locationId: place, open: 2 });
    expect([refused.status, (await refused.json()).field]).toEqual([400, "open"]);
  });

  it("refuses a count with no amount, and a use in a unit that can't be converted", async () => {
    const make = async (name: string) => (await (await call("/ingredients", owner, "POST", { name })).json()).id as string;
    const place = (await (await call("/stock/locations", owner, "POST", { name: "Count shelf" })).json()).id as string;
    const salt = await make("Count salt");
    const item = (await (await call("/stock/items", owner, "POST", { ingredientId: salt, unit: "kg", locationIds: [place] })).json())
      .id as string;
    const level = async () =>
      (await (await call("/stock", cook)).json()).items.find((i: { id: string }) => i.id === item).levels[place] as number;
    expect((await call("/stock/count", cook, "PUT", { itemId: item, locationId: place, qty: 8 })).status).toBe(200);
    // Nothing, empty, blank and false are not counts of 0: refused, and the 8 stays.
    for (const qty of [null, "", "  ", false]) {
      const r = await call("/stock/count", cook, "PUT", { itemId: item, locationId: place, qty });
      expect([r.status, (await r.json()).field], JSON.stringify(qty)).toEqual([400, "qty"]);
    }
    const queued = await (
      await call("/stock/counts", cook, "POST", { counts: [{ itemId: item, locationId: place, qty: null, eventId: crypto.randomUUID() }] })
    ).json();
    expect(queued.results[0]).toMatchObject({ ok: false });
    expect(await level()).toBe(8);
    // A real 0 still counts.
    expect((await call("/stock/count", cook, "PUT", { itemId: item, locationId: place, qty: 0 })).status).toBe(200);
    expect(await level()).toBe(0);

    // Salt is kept in kg and weighs nothing in ml: taking 2 ml off is refused in words, and records nothing.
    await call("/stock/count", cook, "PUT", { itemId: item, locationId: place, qty: 5 });
    const ml = await call("/stock/used", cook, "POST", {
      kind: "wasted",
      ingredientId: salt,
      qty: 2,
      unit: "ml",
      locationId: place,
      reason: "Mouldy",
    });
    const answer = await ml.json();
    expect([ml.status, answer.field]).toEqual([400, "unit"]);
    expect(answer.error).toMatch(/Count salt is kept in a unit that ml can't be converted to, so nothing was taken off/);
    expect(await level()).toBe(5);
    const kg = await call("/stock/used", cook, "POST", {
      kind: "wasted",
      ingredientId: salt,
      qty: 2,
      unit: "kg",
      locationId: place,
      reason: "Mouldy",
    });
    expect(kg.status).toBe(201);
    expect(await level()).toBe(3);
  });

  it("shows stock numbers to managers only, as JSON or CSV", async () => {
    const lemons = (await (await call("/ingredients", owner, "GET")).json()).find((i: { name: string }) => i.name === "Lemons").id;
    const itemId = (await (await call("/stock", owner)).json()).items.find((i: { ingredientId: string }) => i.ingredientId === lemons).id;
    const crate = (await (await call("/stock", owner)).json()).locations.find((l: { name: string }) => l.name === "Crate room").id;
    for (const qty of [26, 20]) {
      const take = (await (await call("/stocktakes", manager, "POST", {})).json()).stocktake.id;
      expect((await call("/stock/count", cook, "PUT", { itemId, locationId: crate, qty, stocktakeId: take })).status).toBe(200);
      expect((await call(`/stocktakes/${take}/finish`, cook, "POST")).status).toBe(200);
    }
    for (const r of ["value", "usage", "waste?from=2000-01-01&to=2100-01-01", "check"])
      expect((await call(`/stock/reports/${r}`, cook)).status).toBe(403);
    // Every figure worked out again from its counts and movements: after all this file did, none is off.
    const check = await (await call("/stock/reports/check", manager)).json();
    expect(check.differences).toEqual([]);
    expect(check.checked).toBeGreaterThan(0);
    const usage = await (await call("/stock/reports/usage", manager)).json();
    expect(usage.items.find((l: { name: string }) => l.name === "Lemons")).toMatchObject({ opening: 26, closing: 20, used: 6 });
    const waste = await (await call("/stock/reports/waste?from=2000-01-01&to=2100-01-01", manager)).json();
    expect(waste.reasons.map((r: { reason: string }) => r.reason)).toContain("Mouldy");
    expect((await call("/stock/reports/waste?from=yesterday&to=2100-01-01", manager)).status).toBe(400);
    // Per group: lemons are food, so the non-food side of each report has none of them.
    const food = await (await call("/stock/reports/usage?group=food", manager)).json();
    expect(food.items.find((l: { name: string }) => l.name === "Lemons")).toBeTruthy();
    expect((await (await call("/stock/reports/usage?group=nonfood", manager)).json()).items).toEqual([]);
    expect((await (await call("/stock/reports/waste?from=2000-01-01&to=2100-01-01&group=nonfood", manager)).json()).reasons).toEqual([]);
    for (const path of ["reports/value", "reports/usage", "reports/waste?from=2000-01-01&to=2100-01-01", "orders/suggestions"])
      expect((await call(`/stock/${path}${path.includes("?") ? "&" : "?"}group=nope`, manager)).status).toBe(400);
    const csv = await call("/stock/reports/value?format=csv&sep=semicolon", manager);
    expect(csv.headers.get("content-disposition")).toMatch(/stock-value-\d{4}-\d{2}-\d{2}\.csv/);
    expect((await csv.text()).replace(/^\uFEFF/, "").split("\r\n")[0]).toBe("Site;Location;Item;Quantity;Unit;Value");
  });
});
