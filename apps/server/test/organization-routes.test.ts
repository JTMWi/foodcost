import { beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { ALLOWED_ORGANIZATION_ROUTES, createApp, organizationRouteOpen } from "../src/app.ts";

/*
 * Hardening 3.2: of the sign-in library's organization routes only the ones the apps use are reachable. The rest are
 * closed on purpose (team changes go through team-routes.ts, which asks for the password again). A library update that
 * adds a route fails the first test until the route is put on one list or the other.
 */
const BLOCKED = [
  "/organization/update",
  "/organization/delete",
  "/organization/check-slug",
  "/organization/get-full-organization",
  "/organization/get-organization",
  "/organization/list",
  "/organization/invite-member",
  "/organization/cancel-invitation",
  "/organization/reject-invitation",
  "/organization/get-invitation",
  "/organization/list-invitations",
  "/organization/list-user-invitations",
  "/organization/remove-member",
  "/organization/update-member-role",
  "/organization/get-active-member",
  "/organization/get-active-member-role",
  "/organization/add-member",
  "/organization/leave",
  "/organization/list-members",
  "/organization/has-permission",
];

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
let companyId: string;
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const post = (path: string, body: unknown = {}) =>
  app.request(`${BASE}/api/auth${path}`, {
    method: "POST",
    headers: { cookie: owner, origin: BASE, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "y".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE });
  const up = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(up.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = company!.id;
});

describe("organization routes of the sign-in library", () => {
  it("are each allowed or blocked on purpose, so an update can't open a door unnoticed", () => {
    const inLibrary = Object.values(auth.api as Record<string, { path?: string }>)
      .map((e) => e.path)
      .filter((p): p is string => typeof p === "string" && p.startsWith("/organization"));
    expect(inLibrary.length).toBeGreaterThan(10);
    const unknown = inLibrary.filter((p) => !ALLOWED_ORGANIZATION_ROUTES.includes(p) && !BLOCKED.includes(p));
    expect(unknown).toEqual([]);
    // What is allowed is still in the library (a renamed route would be caught here).
    for (const p of ALLOWED_ORGANIZATION_ROUTES) expect(inLibrary).toContain(p);
  });

  it("answer 404 for an owner with a fresh session, whatever the spelling of the path", async () => {
    for (const path of [...BLOCKED, "/organization/remove-member/", "/Organization/Remove-Member", "/%6Frganization/remove-member"])
      expect((await post(path, { organizationId: companyId })).status, path).toBe(404);
    expect(organizationRouteOpen("/api/auth/organization")).toBe(false);
    expect(organizationRouteOpen("/api/auth/sign-in/email")).toBe(true);
  });

  it("let the ones the apps use through", async () => {
    expect((await post("/organization/set-active", { organizationId: companyId })).status).toBe(200);
    const made = await post("/organization/create", { name: "Second", slug: "second", country: "BE", currency: "EUR" });
    expect(made.status).toBe(200);
    expect((await post("/organization/accept-invitation", { invitationId: crypto.randomUUID() })).status).not.toBe(404);
  });
});
