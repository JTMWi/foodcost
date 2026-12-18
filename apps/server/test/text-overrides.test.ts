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

describe("the words a business changed (ADR 0036)", () => {
  const get = async (who: string) => (await call("/texts", who)).json();

  it("starts empty, keeps one change per text for everyone and takes it back", async () => {
    expect(await get(cook)).toEqual({ overrides: {} });
    const put = await call("/texts", owner, "PUT", { part: "web", language: "nl", key: "app.home", text: "  Start  " });
    expect(put.status).toBe(200);
    expect((await get(cook)).overrides).toEqual({ web: { nl: { "app.home": "Start" } } });
    const back = await call("/texts", owner, "PUT", { part: "web", language: "nl", key: "app.home", text: "" });
    expect((await back.json()).overrides).toEqual({});
  });

  it("lets only owners and admins change, refuses odd names and is app only", async () => {
    expect((await call("/texts", cook, "PUT", { part: "web", language: "nl", key: "a.b", text: "x" })).status).toBe(403);
    for (const bad of [
      { part: "../x", language: "nl", key: "a.b", text: "x" },
      { part: "web", language: "dutch", key: "a.b", text: "x" },
      { part: "web", language: "nl", key: "a b", text: "x" },
      { part: "web", language: "nl", key: "a.b", text: 3 },
      { part: "web", language: "nl", key: "a.b", text: "x".repeat(2001) },
    ])
      expect((await call("/texts", owner, "PUT", bad)).status).toBe(400);
    const { APP_ONLY } = await import("../src/api-v1.ts");
    expect(APP_ONLY.test("/texts")).toBe(true);
  });
});
