import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * The birthday reward of the loyalty program (ADR 0040): the points a guest gets once a year around their birthday, 0 = off. Only a number
 * of the program: the guest's birth date stays sealed in `loyalty_guests`.
 */
export const loyaltyBirthday = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("loyalty_programs")
      .addColumn("birthday_points", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("loyalty_programs").dropColumn("birthday_points").execute();
  },
});
