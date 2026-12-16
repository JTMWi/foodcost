import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
let cook: string;
let manager: string;
const backupDir = mkdtempSync(join(tmpdir(), "fc-routes-backup-"));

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
}, 30_000);
afterAll(async () => {
  rmSync(backupDir, { recursive: true, force: true });
  await db.close();
});

describe("allergen display (ADR 0028)", () => {
  let flour: string;
  let dough: string;

  it("is off at first: no word of who checked, no marks on lines", async () => {
    const r = await call("/ingredients", owner, "POST", { name: "Flour", allergens: { contains: ["gluten"], mayContain: [], diet: [] } });
    expect(r.status).toBe(201);
    flour = (await r.json()).id;
    const salt = await (await call("/ingredients", owner, "POST", { name: "Salt" })).json();
    const list = await (await call("/ingredients", cook)).json();
    expect(list.find((i: { id: string; name: string; allergenCheck: unknown }) => i.id === flour).allergenCheck).toBeUndefined();
    const d = await call("/recipes", owner, "POST", {
      name: "Dough",
      servings: 2,
      lines: [
        { ingredientId: flour, qty: 500, unit: "g" },
        { ingredientId: salt.id, qty: 5, unit: "g" },
      ],
    });
    dough = (await d.json()).id;
    const view = await (await call(`/recipes/${dough}`, cook)).json();
    expect(view.labels.allergens.detail).toBeUndefined();
    expect(view.lines[0].allergens).toBeUndefined();
    expect((await (await call("/options", cook)).json()).allergenDisplay).toBe(false);
    // Off: everyone sees nutrition as before and the choice is not offered.
    expect(await (await call("/person-settings", cook)).json()).toEqual({ canChoose: false, showNutrition: null, effective: true });
  });

  it("is switched on by someone who may change settings, not by a cook", async () => {
    expect((await call("/options", cook, "PUT", { allergenDisplay: true })).status).toBe(403);
    expect((await call("/options", manager, "PUT", { allergenDisplay: true })).status).toBe(403);
    expect((await call("/options", owner, "PUT", { allergenDisplay: "yes" })).status).toBe(400);
    const on = await call("/options", owner, "PUT", { allergenDisplay: true });
    expect(on.status).toBe(200);
    expect((await on.json()).allergenDisplay).toBe(true);
  });

  it("then shows who checked, by name, to everyone in the business", async () => {
    const list = await (await call("/ingredients", cook)).json();
    expect(list.find((i: { id: string; name: string; allergenCheck: unknown }) => i.id === flour).allergenCheck).toMatchObject({
      by: "Owner",
      source: "typed by hand",
    });
    // A list saved before the display was on is stamped too; one that was never checked has nothing.
    expect(list.find((i: { id: string; name: string; allergenCheck: unknown }) => i.name === "Salt").allergenCheck).toBeNull();
  });

  it("gives every role the same marks and list, and a cook still sees no cost", async () => {
    for (const who of [owner, cook, manager]) {
      const view = await (await call(`/recipes/${dough}`, who)).json();
      expect(view.lines.map((l: { allergens: { status: string } }) => l.allergens.status)).toEqual(["contains", "unchecked"]);
      expect(view.labels.allergens.detail).toEqual({
        contains: [{ allergen: "gluten", from: ["Flour"] }],
        mayContain: [],
        none: [],
        notChecked: ["Salt"],
      });
    }
    expect((await (await call(`/recipes/${dough}`, cook)).json()).totals).toBeUndefined();
  });

  it("lets a cook list what an ingredient contains, but not say it contains none; a manager may", async () => {
    const none = { allergens: { contains: [], mayContain: [], diet: [] } };
    const refused = await call("/ingredients", cook, "POST", { name: "Sugar", ...none });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ field: "allergens" });
    const listed = await call("/ingredients", cook, "POST", { name: "Rye", allergens: { contains: ["gluten"], mayContain: [], diet: [] } });
    expect(listed.status).toBe(201);
    const list = await (await call("/ingredients", owner)).json();
    expect(list.find((i: { id: string; name: string; allergenCheck: unknown }) => i.name === "Rye").allergenCheck).toMatchObject({
      by: "Cook",
    });
    expect((await call("/ingredients", manager, "POST", { name: "Sugar", ...none })).status).toBe(201);
  });
});

describe("each person's own choice to see nutrition (ADR 0028)", () => {
  const get = async (who: string) => (await call("/person-settings", who)).json();

  it("starts off for a cook and on for someone who sees costs, once the display is on", async () => {
    expect(await get(cook)).toEqual({ canChoose: true, showNutrition: null, effective: false });
    expect(await get(manager)).toEqual({ canChoose: true, showNutrition: null, effective: true });
  });

  it("keeps a person's choice as theirs alone, and lets them take it back", async () => {
    const on = await call("/person-settings", cook, "PUT", { showNutrition: true });
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({ canChoose: true, showNutrition: true, effective: true });
    expect(await get(cook)).toMatchObject({ showNutrition: true, effective: true });
    // Nobody else's choice moved.
    expect(await get(manager)).toMatchObject({ showNutrition: null });
    expect(await get(owner)).toMatchObject({ showNutrition: null });
    // A manager may choose to hide it; it is still only theirs.
    expect(await (await call("/person-settings", manager, "PUT", { showNutrition: false })).json()).toMatchObject({ effective: false });
    expect(await get(cook)).toMatchObject({ effective: true });
    // null takes the choice back, and the role's start applies again.
    expect(await (await call("/person-settings", cook, "PUT", { showNutrition: null })).json()).toEqual({
      canChoose: true,
      showNutrition: null,
      effective: false,
    });
  });

  it("refuses anything but on or off, and ignores a person named in the request", async () => {
    expect((await call("/person-settings", cook, "PUT", { showNutrition: "yes" })).status).toBe(400);
    const sneaky = await call("/person-settings", cook, "PUT", { showNutrition: true, userId: "someone-else", key: "x" });
    expect(sneaky.status).toBe(200);
    expect(await get(owner)).toMatchObject({ showNutrition: null });
  });

  it("is not reachable with an API token (it is for the app)", async () => {
    const { APP_ONLY } = await import("../src/api-v1.ts");
    expect(APP_ONLY.test("/person-settings")).toBe(true);
  });
});

describe("allergen suggestions by barcode (ADR 0028, phase 3)", () => {
  let off: Server;
  let flour = "";
  beforeAll(async () => {
    off = createServer((req, res) => {
      const code = new URL(req.url!, "http://x").pathname.split("/").at(-1)!.replace(".json", "");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          code === "5412345000013"
            ? { status: 1, product: { product_name: "Flour", allergens_tags: ["en:gluten"], traces_tags: ["en:sesame-seeds"] } }
            : { status: 0 },
        ),
      );
    });
    await new Promise<void>((r) => off.listen(0, "127.0.0.1", () => r()));
    Object.assign(process.env, {
      OFF_BASE: `http://127.0.0.1:${(off.address() as { port: number }).port}`,
      FOODCOST_IMPORT_ALLOW_PRIVATE: "true",
    });
    flour = (await (await call("/ingredients", owner, "POST", { name: "Barcoded flour" })).json()).id;
    expect((await call("/barcodes", owner, "POST", { ingredientId: flour, code: "5412345000013" })).status).toBeLessThan(300);
  });
  afterAll(() => {
    delete process.env.OFF_BASE;
    delete process.env.FOODCOST_IMPORT_ALLOW_PRIVATE;
    return new Promise<void>((r) => off.close(() => r()));
  });

  it("is for people who may save an ingredient, and asks nothing while the display is off", async () => {
    expect((await call(`/ingredients/${flour}/allergen-suggestions`, cook)).status).toBe(403);
    expect((await call(`/ingredients/nope/allergen-suggestions`, owner)).status).toBe(404);
    await call("/options", owner, "PUT", { allergenDisplay: false });
    expect(await (await call(`/ingredients/${flour}/allergen-suggestions`, owner)).json()).toEqual({
      off: true,
      hasBarcode: false,
      suggestions: [],
      errors: [],
    });
    await call("/options", owner, "PUT", { allergenDisplay: true });
  });

  it("suggests what the database lists, never saves it, and never says 'none' for an empty record", async () => {
    const r = await (await call(`/ingredients/${flour}/allergen-suggestions`, manager)).json();
    expect(r).toMatchObject({
      off: false,
      hasBarcode: true,
      suggestions: [
        { code: "5412345000013", contains: ["gluten"], mayContain: ["sesame"], listed: true, label: "Open Food Facts 5412345000013" },
      ],
      errors: [],
    });
    const list = await (await call("/ingredients", owner)).json();
    expect(list.find((i: { id: string }) => i.id === flour)).toMatchObject({ allergens: null, allergenCheck: null });
  });

  it("takes the source a person names when they accept it, and a re-check mark can be cleared", async () => {
    const saved = await call(`/ingredients/${flour}`, owner, "PATCH", {
      allergens: { contains: ["gluten"], mayContain: ["sesame"], diet: [] },
      allergenSource: "Open Food Facts 5412345000013",
    });
    expect(saved.status).toBe(200);
    const list = await (await call("/ingredients", owner)).json();
    expect(list.find((i: { id: string }) => i.id === flour).allergenCheck).toMatchObject({
      by: "Owner",
      source: "Open Food Facts 5412345000013",
      recheckAt: null,
    });
    expect((await call(`/ingredients/${flour}`, owner, "PATCH", { allergenRecheckDone: true })).status).toBe(200);
    expect((await call(`/ingredients/${flour}`, owner, "PATCH", { allergenRecheckDone: "yes" })).status).toBe(400);
  });
});

describe("the allergen file (ADR 0028, phase 4)", () => {
  it("is for people who read reports, with who checked and when, and says 'not checked' for what nobody checked", async () => {
    expect((await call("/reports/allergens", cook)).status).toBe(403);
    const r = await (await call("/reports/allergens", manager)).json();
    const row = (name: string) => r.rows.find((x: { name: string }) => x.name === name);
    expect(row("Flour")).toMatchObject({
      status: "Contains allergens",
      contains: "Cereals containing gluten",
      checkedBy: "Owner",
      source: "typed by hand",
    });
    expect(row("Salt")).toMatchObject({ status: "Not checked", contains: "", checkedBy: "", checkedOn: null });
    expect(row("Sugar")).toMatchObject({ status: "Contains none (checked)", checkedBy: "Manager" });
    expect(r.columns.map((c: [string, string]) => c[1])).toContain("Where the list came from");
  });

  it("downloads as a spreadsheet file, and is not there while the display is off", async () => {
    const csv = await call("/reports/allergens?format=csv&sep=semicolon", owner);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toMatch(/^attachment; filename="allergens-\d{4}-\d{2}-\d{2}\.csv"$/);
    const text = await csv.text();
    expect(text.split("\n")[0]).toContain("Ingredient;Status;Contains;May contain");
    expect(text).toContain("Salt;Not checked");
    await call("/options", owner, "PUT", { allergenDisplay: false });
    expect((await call("/reports/allergens", owner)).status).toBe(404);
    await call("/options", owner, "PUT", { allergenDisplay: true });
  });
});

describe("the tab each person opens the app on (Home dashboard plan, phase 5)", () => {
  const get = async (who: string) => (await call("/open-on", who)).json();

  it("starts empty, keeps a person's choice as theirs alone and takes it back", async () => {
    expect(await get(cook)).toEqual({ openOn: null, options: ["home", "recipes", "prices", "menu", "stock"] });
    const put = await call("/open-on", cook, "PUT", { openOn: "stock" });
    expect(put.status).toBe(200);
    expect((await put.json()).openOn).toBe("stock");
    expect((await get(cook)).openOn).toBe("stock");
    expect((await get(manager)).openOn).toBeNull();
    expect((await get(owner)).openOn).toBeNull();
    expect((await (await call("/open-on", cook, "PUT", { openOn: null })).json()).openOn).toBeNull();
  });

  it("refuses a tab that does not exist or is not for opening on, and ignores a person named in the request", async () => {
    for (const bad of ["account", "shifts", "", 3, undefined])
      expect((await call("/open-on", cook, "PUT", { openOn: bad })).status).toBe(400);
    expect((await call("/open-on", cook, "PUT", { openOn: "menu", userId: owner })).status).toBe(200);
    expect((await get(owner)).openOn).toBeNull();
  });

  it("is not reachable with an API token (it is for the app)", async () => {
    const { APP_ONLY } = await import("../src/api-v1.ts");
    expect(APP_ONLY.test("/open-on")).toBe(true);
  });
});

describe("the language each person chose (ADR 0015)", () => {
  const get = async (who: string) => (await call("/language", who)).json();

  it("starts empty, keeps a person's choice as theirs alone and takes it back", async () => {
    expect(await get(cook)).toEqual({ language: null, languages: ["en", "nl", "fr"] });
    const put = await call("/language", cook, "PUT", { language: "nl" });
    expect(put.status).toBe(200);
    expect((await put.json()).language).toBe("nl");
    expect((await get(cook)).language).toBe("nl");
    expect((await get(manager)).language).toBeNull();
    expect((await (await call("/language", cook, "PUT", { language: null })).json()).language).toBeNull();
  });

  it("refuses a language that does not exist, ignores a person named in the request and is app only", async () => {
    for (const bad of ["de", "", 3, undefined]) expect((await call("/language", cook, "PUT", { language: bad })).status).toBe(400);
    expect((await call("/language", cook, "PUT", { language: "fr", userId: owner })).status).toBe(200);
    expect((await get(owner)).language).toBeNull();
    const { APP_ONLY } = await import("../src/api-v1.ts");
    expect(APP_ONLY.test("/language")).toBe(true);
  });
});

describe('a cook proposes "contains none" (ADR 0028)', () => {
  let pepper: string;
  let flourId: string;
  const proposalOf = async (who: string, id: string) =>
    (await (await call("/ingredients", who)).json()).find((i: { id: string }) => i.id === id);

  it("is only a note on an ingredient nobody checked, and says who wrote it", async () => {
    await call("/options", owner, "PUT", { allergenDisplay: true });
    pepper = (await (await call("/ingredients", owner, "POST", { name: "Pepper" })).json()).id;
    flourId = (await (await call("/ingredients", owner)).json()).find((i: { name: string }) => i.name === "Flour").id;
    expect((await call(`/ingredients/${pepper}/allergen-proposal`, cook, "POST")).status).toBe(201);
    const row = await proposalOf(manager, pepper);
    expect(row.allergens).toBeNull();
    expect(row.proposal).toMatchObject({ by: "Cook" });
    // Saying it again keeps the first note.
    const first = row.proposal.at;
    expect((await call(`/ingredients/${pepper}/allergen-proposal`, manager, "POST")).status).toBe(201);
    expect((await proposalOf(manager, pepper)).proposal).toMatchObject({ by: "Cook", at: first });
    // The file for managers shows it as still not confirmed.
    const rep = await (await call("/reports/allergens", manager)).json();
    expect(rep.rows.find((x: { name: string }) => x.name === "Pepper")).toMatchObject({ status: "Not checked", proposedBy: "Cook" });
  });

  it("is refused for an ingredient that already has a list, and while the display is off", async () => {
    expect((await call(`/ingredients/${flourId}/allergen-proposal`, cook, "POST")).status).toBe(400);
    await call("/options", owner, "PUT", { allergenDisplay: false });
    expect((await call(`/ingredients/${pepper}/allergen-proposal`, cook, "POST")).status).toBe(400);
    expect((await proposalOf(cook, pepper)).proposal).toBeUndefined();
    await call("/options", owner, "PUT", { allergenDisplay: true });
  });

  it("is turned down only by someone who may confirm, and a saved list answers it", async () => {
    expect((await call(`/ingredients/${pepper}/allergen-proposal`, cook, "DELETE")).status).toBe(403);
    expect((await call(`/ingredients/${pepper}/allergen-proposal`, manager, "DELETE")).status).toBe(200);
    expect((await proposalOf(manager, pepper)).proposal).toBeNull();
    await call(`/ingredients/${pepper}/allergen-proposal`, cook, "POST");
    const none = { allergens: { contains: [], mayContain: [], diet: [] } };
    expect((await call(`/ingredients/${pepper}`, manager, "PATCH", none)).status).toBe(200);
    const row = await proposalOf(manager, pepper);
    expect(row.proposal).toBeNull();
    expect(row.allergens.contains).toEqual([]);
  });
});
