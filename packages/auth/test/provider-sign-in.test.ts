import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { authOptions, createAuth, migrateAuth, type Auth, type AuthConfig, type Invitation } from "../src/index.ts";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const PASSWORD = "correct horse battery staple";

type Gate = NonNullable<ReturnType<typeof authOptions>["user"]["validateUserInfo"]>;
const context = { headers: new Headers({ "x-foodcost-client-ip": "203.0.113.9" }) } as unknown as Parameters<Gate>[1];

for (const target of TARGETS) {
  describe(`sign-in with a provider on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let auth: Auth;
    let gate: Gate;
    const sent: Invitation[] = [];
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: SECRET,
      baseURL: "http://localhost:3000",
      google: { clientId: "id.apps.googleusercontent.com", clientSecret: "secret" },
      sendInvitation: async (i) => {
        sent.push(i);
      },
    });
    const google = (action: "create-user" | "link-account" | "sign-in", email: string, emailVerified = true) =>
      gate({ user: { email, emailVerified }, source: { method: "oauth", oauth: { providerId: "google" }, action } }, context);

    beforeAll(async () => {
      ({ db, close } = await target.open((a) => migrateAuth(config(a))));
      auth = createAuth(config(db));
      gate = authOptions(config(db)).user.validateUserInfo!;
    }, 30_000);
    afterAll(async () => close?.());

    it("offers Google only where this server has credentials", () => {
      expect(Object.keys(authOptions(config(db)).socialProviders)).toEqual(["google"]);
      expect(Object.keys(authOptions({ ...config(db), google: undefined }).socialProviders)).toEqual([]);
    });

    it("never sets a server up: the first account is made with an email and a password", async () => {
      expect(await google("create-user", "john@example.com")).toMatchObject({ error: "set_up_first" });
    });

    it("lets only an invited address make an account, and only when the provider checked it", async () => {
      const first = await auth.api.signUpEmail({
        body: { email: "john@example.com", password: PASSWORD, name: "John" },
        returnHeaders: true,
      });
      const owner = new Headers({
        cookie: first.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      });
      const company = await auth.api.createOrganization({
        headers: owner,
        body: { name: "Brasserie", slug: "brasserie", country: "BE", currency: "EUR" },
      });
      await auth.api.createInvitation({ headers: owner, body: { email: "Sam@Example.com", role: "cook", organizationId: company!.id } });

      await auth.api.createInvitation({ headers: owner, body: { email: "boss@example.com", role: "admin", organizationId: company!.id } });
      await auth.api.createInvitation({
        headers: owner,
        body: { email: "mix@example.com", role: ["cook", "owner"], organizationId: company!.id },
      });
      // Owners and admins keep a password, so a provider does not make their account.
      expect(await google("create-user", "boss@example.com")).toMatchObject({ error: "needs_password" });
      expect(await google("create-user", "mix@example.com")).toMatchObject({ error: "needs_password" });
      expect(await google("create-user", "stranger@example.com")).toMatchObject({ error: "not_invited" });
      expect(await google("create-user", "sam@example.com", false)).toMatchObject({ error: "email_not_verified" });
      expect(await google("create-user", "SAM@example.com")).toBeUndefined();
      // Sign-ins and links of someone already here are checked for a verified address too.
      expect(await google("sign-in", "john@example.com")).toBeUndefined();
      expect(await google("sign-in", "john@example.com", false)).toMatchObject({ error: "email_not_verified" });
      expect(await google("link-account", "john@example.com")).toBeUndefined();
      expect(await google("link-account", "john@example.com", false)).toMatchObject({ error: "email_not_verified" });
    });

    it("leaves other ways of signing in to their own rules", async () => {
      expect(
        await gate({ user: { email: "x@example.com" }, source: { method: "email-password", action: "create-user" } }, context),
      ).toBeUndefined();
    });

    it("writes each refusal to the security log, with no secret in it", async () => {
      const refused = await db.kysely.selectFrom("security_events").selectAll().where("kind", "=", "sign_up.refused").execute();
      expect(refused.length).toBe(7);
      expect(JSON.stringify(refused)).not.toContain("secret");
      expect(JSON.stringify(refused)).toContain("not_invited");
    });
  });
}
