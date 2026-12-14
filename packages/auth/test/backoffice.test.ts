import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createAuth,
  entrantsWithoutTwoStep,
  getBackOfficeTwoStep,
  hasTwoStep,
  migrateAuth,
  setBackOfficeTwoStep,
  type AuthConfig,
} from "../src/index.ts";

const PASSWORD = "correct horse battery staple";

/* "Two-step sign-in to enter the back office": the business's choice, and who it would keep out. */
for (const target of TARGETS) {
  describe(`the back office's two-step choice on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let companyId: string;
    const ids: Record<string, string> = {};
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: "test-secret-that-is-at-least-32-characters-long",
      baseURL: "http://localhost:3000",
    });
    const turnOn = (who: string) =>
      sql`update users set "twoFactorEnabled" = ${target.name === "sqlite" ? 1 : true} where id = ${ids[who]}`.execute(db.kysely);

    beforeAll(async () => {
      ({ db, close } = await target.open((a) => migrateAuth(config(a))));
      const auth = createAuth(config(db));
      const up = await auth.api.signUpEmail({ body: { email: "o@example.com", password: PASSWORD, name: "Olga" }, returnHeaders: true });
      ids.owner = up.response.user.id;
      const headers = new Headers({
        cookie: up.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      });
      companyId = (await auth.api.createOrganization({ headers, body: { name: "A", slug: "a", country: "BE", currency: "EUR" } }))!.id;
      // Two more people, written as the sign-in library would: a manager (may enter) and a cook (may not).
      for (const [who, name, role] of [
        ["manager", "Mia", "manager"],
        ["cook", "Cas", "cook"],
      ] as const) {
        ids[who] = `u-${who}`;
        await sql`insert into users (id, name, email, "emailVerified", "createdAt", "updatedAt")
          select ${ids[who]}, ${name}, ${`${who}@example.com`}, "emailVerified", "createdAt", "updatedAt" from users where id = ${ids.owner}`.execute(
          db.kysely,
        );
        await sql`insert into memberships (id, "organizationId", "userId", role, "createdAt")
          select ${`m-${who}`}, "organizationId", ${ids[who]}, ${role}, "createdAt" from memberships where "userId" = ${ids.owner}`.execute(
          db.kysely,
        );
      }
    }, 30_000);
    afterAll(async () => close?.());

    it("is off until chosen, and takes only on or off", async () => {
      await withCompany(db, companyId, async (s) => {
        expect(await getBackOfficeTwoStep(s)).toBe(false);
        await expect(setBackOfficeTwoStep(s, "yes")).rejects.toThrow("Choose on or off.");
        expect(await setBackOfficeTwoStep(s, true, 10)).toBe(true);
        expect(await getBackOfficeTwoStep(s)).toBe(true);
        expect(await setBackOfficeTwoStep(s, false, 20)).toBe(false);
        expect(await getBackOfficeTwoStep(s)).toBe(false);
      });
    });

    it("names who may enter without two-step sign-in, and never someone who may not enter", async () => {
      expect((await entrantsWithoutTwoStep(db, companyId)).map((p) => p.name)).toEqual(["Mia", "Olga"]);
      expect(await hasTwoStep(db, ids.owner!)).toBe(false);
      await turnOn("owner");
      expect(await hasTwoStep(db, ids.owner!)).toBe(true);
      expect((await entrantsWithoutTwoStep(db, companyId)).map((p) => p.name)).toEqual(["Mia"]);
      await turnOn("manager");
      expect(await entrantsWithoutTwoStep(db, companyId)).toEqual([]);
      expect(await hasTwoStep(db, "nobody")).toBe(false);
    });
  });
}
