import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createAuth, migrateAuth, type Auth, type AuthConfig, type Invitation } from "../src/index.ts";

/**
 * What the sign-in library does with several roles and with role names it does not know (ADR 0027). Roles are
 * stored as one text with commas. Several known roles work; an unknown name is refused when a role is given or
 * changed through the library, though it is read back without complaint, and a person whose only roles are
 * unknown to the library is refused by the library's own organization routes. Custom roles therefore have to be
 * written by our own code (team.ts) and every check has to go through our own can(); this test says so, and
 * fails when a library update changes any of it.
 */
const PASSWORD = "correct horse battery staple";
const cookieFrom = (h: Headers) =>
  new Headers({
    cookie: h
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  });

for (const target of TARGETS) {
  describe(`library roles on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let auth: Auth;
    let owner: Headers;
    let companyId: string;
    const sent: Invitation[] = [];
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: "test-secret-that-is-at-least-32-characters-long",
      baseURL: "http://localhost:3000",
      sendInvitation: async (i) => {
        sent.push(i);
      },
    });

    beforeAll(async () => {
      ({ db, admin, close } = await target.open((a) => migrateAuth(config(a))));
      auth = createAuth(config(db));
      const up = await auth.api.signUpEmail({ body: { email: "o@example.com", password: PASSWORD, name: "O" }, returnHeaders: true });
      owner = cookieFrom(up.headers);
      companyId = (await auth.api.createOrganization({ headers: owner, body: { name: "B", slug: "b", country: "BE", currency: "EUR" } }))!
        .id;
    }, 30_000);
    afterAll(async () => close?.());

    it("keeps several known roles as one text with commas, in invitations and memberships", async () => {
      const made = await auth.api.createInvitation({
        headers: owner,
        body: { email: "a@example.com", role: ["cook", "chef"], organizationId: companyId },
      });
      expect(made.role).toBe("cook,chef");
      const id = sent.at(-1)!.url.split("/").at(-1)!;
      const up = await auth.api.signUpEmail({
        headers: new Headers({ "x-invitation-id": id }),
        body: { email: "a@example.com", password: PASSWORD, name: "A" },
        returnHeaders: true,
      });
      await auth.api.acceptInvitation({ headers: cookieFrom(up.headers), body: { invitationId: id } });
      const { members } = await auth.api.listMembers({ headers: owner, query: { organizationId: companyId } });
      const a = members.find((m) => m.role !== "owner")!;
      expect(a.role).toBe("cook,chef");
      const changed = await auth.api.updateMemberRole({
        headers: owner,
        body: { memberId: a.id, role: ["manager", "cook"], organizationId: companyId },
      });
      expect(changed?.role).toBe("manager,cook");
    });

    it("refuses a role name it does not know, so a custom role is written by our own code", async () => {
      await expect(
        auth.api.createInvitation({
          headers: owner,
          body: { email: "c@example.com", role: "pastry" as "cook", organizationId: companyId },
        }),
      ).rejects.toThrow(/ROLE_NOT_FOUND/);
      const { members } = await auth.api.listMembers({ headers: owner, query: { organizationId: companyId } });
      const a = members.find((m) => m.role !== "owner")!;
      await expect(
        auth.api.updateMemberRole({ headers: owner, body: { memberId: a.id, role: "pastry" as "cook", organizationId: companyId } }),
      ).rejects.toThrow(/ROLE_NOT_FOUND/);
    });

    it("reads a stored custom role back, and refuses its holder the library's own organization routes", async () => {
      const { rows } = await sql<{ id: string }>`select id from memberships where role like 'manager%'`.execute(admin.kysely);
      await sql`update memberships set role = 'pastry,cook' where id = ${rows[0]!.id}`.execute(admin.kysely);
      const { members } = await auth.api.listMembers({ headers: owner, query: { organizationId: companyId } });
      expect(members.map((m) => m.role)).toContain("pastry,cook");
      const sign = await auth.api.signInEmail({ body: { email: "a@example.com", password: PASSWORD }, returnHeaders: true });
      await expect(
        auth.api.createInvitation({
          headers: cookieFrom(sign.headers),
          body: { email: "d@example.com", role: "cook", organizationId: companyId },
        }),
      ).rejects.toThrow(/not allowed/i);
    });
  });
}
