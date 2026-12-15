import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, resetLinkForEmail, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { resetPasswordCommand } from "../src/cli.ts";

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
const call = (path: string, cookie: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...extra },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
/** Writes a membership's role text as it is, the way our own role writes do. */
const setRole = async (memberId: string, role: string) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the sign-in library's table is not in our schema types
  await (db.kysely as any).updateTable("memberships").set({ role }).where("id", "=", memberId).execute();
};
const confirm = (cookie: string) => call("/kitchen/confirm-password", cookie, "POST", { password: PASSWORD });

/** Signs up with an invitation link, as the join screen does, and opens the business. */
async function join(link: string, email: string, name: string): Promise<string> {
  const id = link.split("/").at(-1)!;
  const info = await call(`/invitations/${id}`, "");
  expect(info.status).toBe(200);
  const res = await call("/auth/sign-up/email", "", "POST", { email, password: PASSWORD, name }, { "x-invitation-id": id });
  expect(res.status).toBe(200);
  const cookie = cookies(res.headers);
  expect((await call("/auth/organization/accept-invitation", cookie, "POST", { invitationId: id })).status).toBe(200);
  expect((await call("/auth/organization/set-active", cookie, "POST", { organizationId: companyId })).status).toBe(200);
  return cookie;
}

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "z".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = company!.id;
}, 30_000);
afterAll(async () => {
  await db.close();
});

describe("team", () => {
  let admin: string;
  let cook: string;
  let cookMember: string;
  let adminMember: string;

  it("invites someone and gives the link to send, which the join screen can read", async () => {
    await confirm(owner);
    const res = await call("/kitchen/team/invitations", owner, "POST", { email: "Ada@Example.com", role: "admin" });
    expect(res.status).toBe(201);
    const inv = await res.json();
    expect(inv).toMatchObject({ email: "ada@example.com", role: "admin" });
    expect(inv.link).toBe(`${BASE}/#join/${inv.id}`);
    const info = await (await call(`/invitations/${inv.id}`, "")).json();
    expect(info).toMatchObject({
      email: "ada@example.com",
      role: "admin",
      companyName: "Bistro",
      inviterName: "Olga Owner",
      hasAccount: false,
    });
    admin = await join(inv.link, "ada@example.com", "Ada Admin");
  });

  it("answers nothing for a made-up or used invitation", async () => {
    expect((await call("/invitations/made-up-invitation-id-123", "")).status).toBe(404);
    const team = await (await call("/kitchen/team", owner)).json();
    expect(team.invitations).toEqual([]);
  });

  it("explains bad invitations next to the field", async () => {
    const bad = await call("/kitchen/team/invitations", owner, "POST", { email: "not an address", role: "cook" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Enter their email address, like sam@example.com.", field: "email" });
    const role = await call("/kitchen/team/invitations", owner, "POST", { email: "x@example.com", role: "sous-chef" });
    expect((await role.json()).field).toBe("roles");
  });

  it("lets an admin invite a cook but not an owner", async () => {
    const asOwner = await call("/kitchen/team/invitations", admin, "POST", { email: "boss@example.com", role: "owner" });
    expect(asOwner.status).toBe(403);
    expect((await asOwner.json()).error).toBe("Only an owner can make someone an owner.");
    const res = await call("/kitchen/team/invitations", admin, "POST", { email: "sam@example.com", role: "cook" });
    expect(res.status).toBe(201);
    const again = await call("/kitchen/team/invitations", admin, "POST", { email: "sam@example.com", role: "cook" });
    expect(again.status).toBe(409);
    cook = await join((await res.json()).link, "sam@example.com", "Sam Cook");
  });

  it("shows owners and admins the team, and nobody else", async () => {
    expect((await call("/kitchen/team", cook)).status).toBe(403);
    const team = await (await call("/kitchen/team", admin)).json();
    expect(team.members.map((m: { name: string; role: string }) => `${m.name}:${m.role}`)).toEqual([
      "Ada Admin:admin",
      "Olga Owner:owner",
      "Sam Cook:cook",
    ]);
    expect(team.roles.find((r: { key: string }) => r.key === "owner").canGive).toBe(false);
    expect(team.members.find((m: { you: boolean }) => m.you).name).toBe("Ada Admin");
    cookMember = team.members.find((m: { role: string }) => m.role === "cook").id;
    adminMember = team.members.find((m: { role: string }) => m.role === "admin").id;
  });

  it("asks for the password again before changing a role, then changes it", async () => {
    const first = await call(`/kitchen/team/members/${cookMember}`, admin, "PATCH", { role: "manager" });
    expect(first.status).toBe(403);
    expect((await first.json()).reauth).toBe(true);
    expect((await confirm(admin)).status).toBe(200);
    expect((await call(`/kitchen/team/members/${cookMember}`, admin, "PATCH", { role: "manager" })).status).toBe(200);
    const team = await (await call("/kitchen/team", owner)).json();
    // Kitchen help is a role of its own with a cook's rights: offered in the list, and it sticks.
    expect(team.roles.map((r: { key: string }) => r.key)).toContain("kitchen_help");
    expect((await call(`/kitchen/team/members/${cookMember}`, admin, "PATCH", { role: "kitchen_help" })).status).toBe(200);
    const helping = await (await call("/kitchen/team", admin)).json();
    expect(helping.members.find((m: { id: string }) => m.id === cookMember).role).toBe("kitchen_help");
    expect((await call(`/kitchen/team/members/${cookMember}`, admin, "PATCH", { role: "manager" })).status).toBe(200);
    expect(team.members.find((m: { id: string }) => m.id === cookMember).role).toBe("manager");
  });

  it("keeps admins away from owners and from their own role", async () => {
    const team = await (await call("/kitchen/team", owner)).json();
    const ownerMember = team.members.find((m: { role: string }) => m.role === "owner").id;
    expect((await call(`/kitchen/team/members/${ownerMember}`, admin, "PATCH", { role: "cook" })).status).toBe(403);
    expect((await call(`/kitchen/team/members/${ownerMember}`, admin, "DELETE")).status).toBe(403);
    expect((await call(`/kitchen/team/members/${adminMember}`, admin, "PATCH", { role: "owner" })).status).toBe(403);
    const self = await call(`/kitchen/team/members/${adminMember}`, admin, "DELETE");
    expect(self.status).toBe(400);
  });

  it("keeps an admin from resetting the password of an owner who also holds another role", async () => {
    const team = await (await call("/kitchen/team", owner)).json();
    const ownerMember = team.members.find((m: { role: string }) => m.role === "owner").id;
    await setRole(ownerMember, "owner,chef");
    try {
      expect((await confirm(admin)).status).toBe(200);
      for (const way of ["reset-password", "reset-link"]) {
        const res = await call(`/kitchen/team/members/${ownerMember}/${way}`, admin, "POST");
        expect(res.status, way).toBe(403);
        expect((await res.json()).error).toBe("Only an owner can reset an owner's password.");
      }
    } finally {
      await setRole(ownerMember, "owner");
    }
  });

  it("refuses a new password for someone who may do more than the person asking", async () => {
    // A role the business made that may change settings and nothing else, held for a moment by the manager.
    await withCompany(db, companyId, (s) =>
      s
        .insertInto("company_roles", {
          id: "role-helper",
          key: "r_helper01",
          name: "Office help",
          switches: JSON.stringify(["settings.read", "settings.write"]),
          preset: null,
          preset_snapshot: null,
          task_level: "staff",
          plans_all: 0,
          plan_positions: "[]",
          plan_sites: "[]",
          created_at: 1,
          archived_at: null,
        })
        .execute(),
    );
    await setRole(cookMember, "r_helper01");
    try {
      expect((await confirm(cook)).status).toBe(200);
      for (const way of ["reset-password", "reset-link"]) {
        const res = await call(`/kitchen/team/members/${adminMember}/${way}`, cook, "POST");
        expect(res.status, way).toBe(403);
        expect((await res.json()).error).toBe(
          "This person has rights you don't have yourself, so you can't reset their password. Ask an owner.",
        );
      }
    } finally {
      await setRole(cookMember, "manager");
      await withCompany(db, companyId, (s) => s.deleteFrom("company_roles").where("key", "=", "r_helper01").execute());
    }
  });

  it("gives a temporary password that works, and signs the person out", async () => {
    const res = await call(`/kitchen/team/members/${cookMember}/reset-password`, admin, "POST");
    expect(res.status).toBe(200);
    const { password } = await res.json();
    expect(password).toMatch(/^([a-z]+-){4}\d{2}$/);
    expect((await call("/me", cook)).status).toBe(401);
    const old = await call("/auth/sign-in/email", "", "POST", { email: "sam@example.com", password: PASSWORD });
    expect(old.status).toBe(401);
    const signIn = await call("/auth/sign-in/email", "", "POST", { email: "sam@example.com", password });
    expect(signIn.status).toBe(200);
    const log = await (await call("/kitchen/security-log", owner)).json();
    expect(JSON.stringify(log)).toContain("password.reset_by_admin");
    expect(JSON.stringify(log)).not.toContain(password);
  });

  it("makes a one-time reset link that lets the person choose their own password, once", async () => {
    // Like the temporary password, it needs the password typed again.
    const refused = await call(`/kitchen/team/members/${cookMember}/reset-link`, "", "POST");
    expect(refused.status).toBe(401);
    expect((await confirm(admin)).status).toBe(200);
    const res = await call(`/kitchen/team/members/${cookMember}/reset-link`, admin, "POST");
    expect(res.status).toBe(200);
    const { link, expiresAt } = await res.json();
    expect(link).toMatch(new RegExp(`^${BASE}/#reset/[A-Za-z0-9_-]{40,}$`));
    expect(expiresAt - Date.now()).toBeGreaterThan(55 * 60_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(60 * 60_000);
    const token = link.split("/").at(-1)!;

    // The page sends the token and the new password to Better Auth.
    const NEW = "a brand new long password";
    expect((await call("/auth/reset-password", "", "POST", { token, newPassword: "short" })).status).toBe(400);
    expect((await call("/auth/reset-password", "", "POST", { token: "not-a-token", newPassword: NEW })).status).toBe(400);
    expect((await call("/auth/reset-password", "", "POST", { token, newPassword: NEW })).status).toBe(200);
    expect((await call("/auth/sign-in/email", "", "POST", { email: "sam@example.com", password: NEW })).status).toBe(200);
    // Used once.
    expect((await call("/auth/reset-password", "", "POST", { token, newPassword: "another long password" })).status).toBe(400);

    const log = JSON.stringify(await (await call("/kitchen/security-log", owner)).json());
    expect(log).toContain("password.reset_link_made");
    expect(log).toContain("password.reset_with_link");
    expect(log).not.toContain(token);
    expect(log).not.toContain(NEW);
  });

  it("keeps the same limits on reset links as on temporary passwords", async () => {
    expect((await confirm(admin)).status).toBe(200);
    expect((await call(`/kitchen/team/members/${adminMember}/reset-link`, admin, "POST")).status).toBe(400);
    const team = await (await call("/kitchen/team", owner)).json();
    const ownerMember = team.members.find((m: { role: string }) => m.role === "owner").id;
    expect((await call(`/kitchen/team/members/${ownerMember}/reset-link`, admin, "POST")).status).toBe(403);
    expect((await call(`/kitchen/team/members/nobody/reset-link`, admin, "POST")).status).toBe(404);
  });

  it("gives whoever runs the server a link for any account, and refuses a link that has run out", async () => {
    const text = await resetPasswordCommand({ auth, db, baseURL: BASE, email: " Sam@Example.com " });
    const token = text.match(/#reset\/([A-Za-z0-9_-]+)/)![1]!;
    expect(text).toContain("works once");
    const NEW = "sam new long password again";
    expect((await call("/auth/reset-password", "", "POST", { token, newPassword: NEW })).status).toBe(200);
    expect((await call("/auth/sign-in/email", "", "POST", { email: "sam@example.com", password: NEW })).status).toBe(200);
    await expect(resetPasswordCommand({ auth, db, baseURL: BASE, email: "nobody@example.com" })).rejects.toThrow(
      /No account has the address/,
    );
    // An hour and a minute later it no longer works.
    const old = await resetLinkForEmail(auth, db, "sam@example.com", Date.now() - 61 * 60_000);
    expect((await call("/auth/reset-password", "", "POST", { token: old.token, newPassword: "yet another long one" })).status).toBe(400);
  });

  it("refuses a temporary password for someone who also works elsewhere", async () => {
    const other = await auth.api.createOrganization({
      headers: new Headers({ cookie: owner }),
      body: { name: "Cafe Two", slug: "cafe-two", country: "BE", currency: "EUR" },
    });
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie: owner }), body: { organizationId: companyId } });
    const inv = await auth.api.createInvitation({
      headers: new Headers({ cookie: owner }),
      body: { email: "ada@example.com", role: "cook", organizationId: other!.id },
    });
    await auth.api.acceptInvitation({ headers: new Headers({ cookie: admin }), body: { invitationId: inv.id } });
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie: admin }), body: { organizationId: companyId } });
    expect((await confirm(owner)).status).toBe(200);
    const res = await call(`/kitchen/team/members/${adminMember}/reset-password`, owner, "POST");
    expect(res.status).toBe(409);
  });

  it("removes someone, after the password, and they lose the business", async () => {
    expect((await call(`/kitchen/team/members/${cookMember}`, owner, "DELETE")).status).toBe(200);
    const team = await (await call("/kitchen/team", owner)).json();
    expect(team.members.some((m: { id: string }) => m.id === cookMember)).toBe(false);
  });

  it("tells someone who is in no business any more that they can't make one, and refuses when they try", async () => {
    // Their password was changed by the reset above, which ended the older sessions: they sign in again.
    const signIn = await call("/auth/sign-in/email", "", "POST", { email: "sam@example.com", password: "sam new long password again" });
    expect(signIn.status).toBe(200);
    const sam = cookies(signIn.headers);
    const me = await (await call("/me", sam)).json();
    expect(me).toMatchObject({ companies: [], activeCompany: null, mayCreateCompany: false });
    const made = await call("/auth/organization/create", sam, "POST", { name: "My own", slug: "my-own", country: "BE", currency: "EUR" });
    expect(made.status).toBe(403);
    // Someone in a business is not told either way: the question only comes up without one.
    expect("mayCreateCompany" in (await (await call("/me", owner)).json())).toBe(false);
  });

  it("cancels an invitation, after which its link stops working", async () => {
    const inv = await (await call("/kitchen/team/invitations", owner, "POST", { email: "late@example.com", role: "viewer" })).json();
    expect((await call(`/kitchen/team/invitations/${inv.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/invitations/${inv.id}`, "")).status).toBe(404);
    const signUp = await call(
      "/auth/sign-up/email",
      "",
      "POST",
      { email: "late@example.com", password: PASSWORD, name: "Late" },
      { "x-invitation-id": inv.id },
    );
    expect(signUp.status).toBe(403);
  });
});
