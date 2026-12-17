import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import type { Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createAuth, migrateAuth, type AuthChanges, type AuthConfig } from "../src/index.ts";

/* The sign-in library changes its own tables after the app's steps: a copy is asked for first, only when there is something to change and accounts to lose. */
for (const target of TARGETS) {
  describe(`before the sign-in tables change, on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: "test-secret-that-is-at-least-32-characters-long",
      baseURL: "http://localhost:3000",
      sendInvitation: async () => {},
    });
    const asked: AuthChanges[] = [];
    const before = async (c: AuthChanges) => void asked.push(c);

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
    }, 30_000);
    afterAll(async () => close?.());

    it("asks nothing on a new install, even though every table is made", async () => {
      await migrateAuth(config(admin), { beforeChange: before });
      expect(asked).toEqual([]);
    });

    it("asks nothing when there is nothing to change", async () => {
      await createAuth(config(admin)).api.signUpEmail({
        body: { email: "o@example.com", password: "correct horse battery staple", name: "O" },
      });
      await migrateAuth(config(admin), { beforeChange: before });
      expect(asked).toEqual([]);
    });

    it("asks first, once, when a table is missing and accounts exist, and a refusal leaves the table missing", async () => {
      await sql`drop table two_factors`.execute(admin.kysely);
      await expect(
        migrateAuth(config(admin), {
          beforeChange: async (c) => {
            asked.push(c);
            throw new Error("no copy");
          },
        }),
      ).rejects.toThrow("no copy");
      expect(asked).toHaveLength(1);
      expect(asked[0]!.created).toContain("two_factors");
      await expect(sql`select 1 from two_factors`.execute(admin.kysely)).rejects.toThrow();
      // Allowed: the table comes back.
      await migrateAuth(config(admin), { beforeChange: before });
      expect(asked).toHaveLength(2);
      await sql`select 1 from two_factors`.execute(admin.kysely);
    });
  });
}
