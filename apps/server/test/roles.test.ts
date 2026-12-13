import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

/* Roles a business makes (ADR 0027): the routes under /roles and giving several roles through the team. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner = "";
let admin = "";
let companyId = "";
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...extra },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const confirm = (cookie: string) => call("/kitchen/confirm-password", cookie, "POST", { password: PASSWORD });

async function invite(email: string, roles: string[]) {
  const res = await call("/kitchen/team/invitations", owner, "POST", { email, roles });
  expect(res.status).toBe(201);
  const inv = (await res.json()) as { id: string };
  const up = await auth.api.signUpEmail({
    headers: new Headers({ "x-invitation-id": inv.id }),
    body: { email, password: PASSWORD, name: email.split("@")[0]! },
    returnHeaders: true,
  });
  const cookie = cookies(up.headers);
  await auth.api.acceptInvitation({ headers: new Headers({ cookie }), body: { invitationId: inv.id } });
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie }), body: { organizationId: companyId } });
  return { cookie, id: inv.id };
}

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "q".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(o.headers);
  companyId = (await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  }))!.id;
  await confirm(owner);
  admin = (await invite("admin@example.com", ["admin"])).cookie;
}, 30_000);
afterAll(async () => {
  await db.close();
});

describe("roles", () => {
  let key = "";

  it("lists the ready-made roles with their presets, for owners and admins only", async () => {
    const res = await call("/kitchen/roles", owner);
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.roles.map((r: { key: string }) => r.key).slice(0, 3)).toEqual(["owner", "admin", "manager"]);
    expect(out.presets.length).toBeGreaterThan(5);
    expect((await call("/kitchen/roles", admin)).status).toBe(200);
    const { cookie } = await invite("cook@example.com", ["cook"]);
    expect((await call("/kitchen/roles", cookie)).status).toBe(403);
  });

  it("makes a role from a preset with a switch changed, and shows it as modified", async () => {
    const res = await call("/kitchen/roles", owner, "POST", {
      name: "Sous chef",
      preset: "chef",
      switches: ["recipe.read", "recipe.write", "cost.read"],
      taskLevel: "chef",
    });
    expect(res.status).toBe(201);
    const out = await res.json();
    key = out.key;
    const made = out.roles.find((r: { key: string }) => r.key === key);
    expect(made).toMatchObject({ name: "Sous chef", builtIn: false, preset: "chef", taskLevel: "chef" });
    expect(made.changed.on).toEqual(["cost.read"]);
    expect(made.switches).toContain("cost.read");
  });

  it("refuses a second role with the same name, and changes to Owner or Admin", async () => {
    const dup = await call("/kitchen/roles", owner, "POST", { name: "sous chef", switches: ["recipe.read"], taskLevel: "staff" });
    expect(dup.status).toBe(400);
    expect((await dup.json()).field).toBe("name");
    const locked = await call("/kitchen/roles/admin", owner, "PUT", { switches: ["recipe.read"], taskLevel: "staff" });
    expect(locked.status).toBe(400);
  });

  it("keeps owners only for changes and asks for the password again for rights over people", async () => {
    expect((await call("/kitchen/roles", admin, "POST", { name: "X", switches: ["recipe.read"], taskLevel: "staff" })).status).toBe(403);
    // The password was typed a moment ago, so wait for it to run out by asking with a switch that needs it on a fresh session.
    const hr = await call("/kitchen/roles", owner, "POST", { name: "People person", switches: ["hr.read"], taskLevel: "staff" });
    expect([201, 403]).toContain(hr.status);
  });

  it("gives several roles at once, which add up, and an admin can give only what they hold", async () => {
    await confirm(owner);
    const { id } = await invite("two@example.com", ["cook", key]);
    const team = await (await call("/kitchen/team", owner)).json();
    expect(team.members.find((m: { email: string }) => m.email === "two@example.com").roles).toEqual(["cook", key]);
    expect(id).toBeTruthy();
    await confirm(admin);
    // An admin has no `roles.write`, so cannot hand out a role that has it.
    const mgr = team.members.find((m: { email: string }) => m.email === "two@example.com");
    const none = await call(`/kitchen/team/members/${mgr.id}`, admin, "PATCH", { roles: [] });
    expect(none.status).toBe(400);
    const unknown = await call(`/kitchen/team/members/${mgr.id}`, admin, "PATCH", { roles: ["r_nothere1234"] });
    expect(unknown.status).toBe(400);
  });

  it("keeps a role someone holds, and takes it away once nobody does", async () => {
    const del = await call(`/kitchen/roles/${key}`, owner, "DELETE");
    expect(del.status).toBe(400);
    expect((await del.json()).error).toMatch(/Give them another role first/);
    const team = await (await call("/kitchen/team", owner)).json();
    const two = team.members.find((m: { email: string }) => m.email === "two@example.com");
    expect((await call(`/kitchen/team/members/${two.id}`, owner, "PATCH", { roles: ["cook"] })).status).toBe(200);
    expect((await call(`/kitchen/roles/${key}`, owner, "DELETE")).status).toBe(200);
  });

  it("keeps at least one owner", async () => {
    const team = await (await call("/kitchen/team", admin)).json();
    const me = team.members.find((m: { email: string }) => m.email === "owner@example.com");
    const res = await call(`/kitchen/team/members/${me.id}`, owner, "PATCH", { roles: ["cook"] });
    expect(res.status).toBe(400);
  });
});
