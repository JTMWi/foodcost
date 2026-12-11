import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Wrong passwords are counted per account and address, so someone who only
 * knows an email address locks out their own address, not the account's owner.
 * The row with address "*" counts every address together and locks the account
 * for everyone at a higher number (guessing spread over many addresses).
 *
 * The old table was keyed by email alone. Its rows live for minutes, so it is
 * made again empty: a lock in force at the moment of the upgrade is lifted.
 */
export const lockoutPerAddress = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.dropTable("sign_in_failures").ifExists().execute();
    await db.schema
      .createTable("sign_in_failures")
      .addColumn("email", "text", (c) => c.notNull())
      .addColumn("ip", "text", (c) => c.notNull())
      .addColumn("failures", "integer", (c) => c.notNull())
      .addColumn("first_at", "bigint", (c) => c.notNull())
      .addColumn("locked_until", "bigint")
      .addPrimaryKeyConstraint("sign_in_failures_pk", ["email", "ip"])
      .execute();
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("sign_in_failures").ifExists().execute();
    await db.schema
      .createTable("sign_in_failures")
      .addColumn("email", "text", (c) => c.primaryKey())
      .addColumn("failures", "integer", (c) => c.notNull())
      .addColumn("first_at", "bigint", (c) => c.notNull())
      .addColumn("locked_until", "bigint")
      .execute();
  },
});
