import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { HOME_BLOCKS } from "@foodcost/auth";
import { HOME_DEFAULT } from "../../../packages/ui/src/home-blocks.ts";
import { createApp } from "../src/app.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { appOfPath } from "../src/app-routes.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
let cook: string;
const backupDir = mkdtempSync(join(tmpdir(), "fc-home-layout-"));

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
}, 30_000);
afterAll(async () => {
  rmSync(backupDir, { recursive: true, force: true });
  await db.close();
});

/* A person's own order of Home's blocks (ADR 0032, "Blocks a person can arrange"). */
describe("the order of Home's blocks, per person", () => {
  const get = async (who: string) => (await call("/home-layout", who)).json();

  it("knows the same blocks as the screens", () => {
    expect([...HOME_BLOCKS].sort()).toEqual([...HOME_DEFAULT].sort());
  });

  it("starts empty, keeps a person's order and hidden blocks as theirs alone, and goes back to the standard", async () => {
    expect(await get(cook)).toEqual({ layout: null, blocks: [...HOME_BLOCKS] });
    const put = await call("/home-layout", cook, "PUT", { order: ["clock", "next-shift", "low-stock"], hidden: ["hours"] });
    expect(put.status).toBe(200);
    expect((await put.json()).layout).toEqual({ order: ["clock", "next-shift", "low-stock"], hidden: ["hours"] });
    expect((await get(cook)).layout).toEqual({ order: ["clock", "next-shift", "low-stock"], hidden: ["hours"] });
    expect((await get(owner)).layout).toBeNull();
    // Hiding nothing and ordering nothing is still a choice: it is kept as one.
    expect((await (await call("/home-layout", cook, "PUT", {})).json()).layout).toEqual({ order: [], hidden: [] });
    expect((await (await call("/home-layout", cook, "DELETE")).json()).layout).toBeNull();
    expect((await get(cook)).layout).toBeNull();
  });

  it("refuses a block that does not exist, a block named twice and anything that is not a list", async () => {
    for (const bad of [
      { order: ["clock", "prices"] },
      { order: ["clock", "clock"] },
      { hidden: ["everything"] },
      { hidden: ["hours", "hours"] },
      { order: "clock" },
      { order: [1, 2] },
      { hidden: { clock: true } },
      { order: [...HOME_BLOCKS, "clock"] },
    ])
      expect((await call("/home-layout", cook, "PUT", bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await get(cook)).layout).toBeNull();
  });

  it("ignores a person named in the request", async () => {
    expect((await call("/home-layout", cook, "PUT", { order: ["sold"], userId: "someone-else", key: "app.openOn" })).status).toBe(200);
    expect((await get(owner)).layout).toBeNull();
    expect((await (await call("/open-on", cook)).json()).openOn).toBeNull();
  });

  it("leaves out a saved block that no longer exists, without an error", async () => {
    await db.kysely
      .updateTable("person_settings")
      .set({ value: JSON.stringify({ v: 1, order: ["gone", "sold", "clock"], hidden: ["gone"] }) })
      .where("key", "=", "home.layout")
      .execute();
    expect((await get(cook)).layout).toEqual({ order: ["sold", "clock"], hidden: [] });
    await db.kysely.updateTable("person_settings").set({ value: "not json" }).where("key", "=", "home.layout").execute();
    expect((await get(cook)).layout).toBeNull();
  });

  it("needs a sign-in, is for the app only, and answers whichever apps the business uses", async () => {
    expect((await call("/home-layout", "")).status).toBe(401);
    expect(APP_ONLY.test("/home-layout")).toBe(true);
    expect(appOfPath("/api/kitchen/home-layout")).toBeNull();
    // A business that only plans shifts: food costing routes close, this one stays.
    expect((await call("/apps", owner, "PUT", { kitchen: false, shifts: true })).status).toBe(200);
    expect((await call("/open-on", cook)).status).toBe(403);
    expect((await call("/home-layout", cook)).status).toBe(200);
    expect((await call("/home-layout", cook, "PUT", { order: ["clock"] })).status).toBe(200);
    // And one that only costs food.
    expect((await call("/apps", owner, "PUT", { kitchen: true, shifts: false })).status).toBe(200);
    expect((await get(cook)).layout).toEqual({ order: ["clock"], hidden: [] });
  });
});
