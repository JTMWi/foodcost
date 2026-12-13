import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    expect(list.find((i: { id: string; name: string; allergenCheck: unknown }) => i.id === flour).allergenCheck).toBeNull();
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
