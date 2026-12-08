import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Security log and account lock-out (ASVS 5.0 V16 and V6.3).
 * - security_events: sign-ins, lock-outs, role changes, restores and refusals, kept 180 days.
 *   Shared: a failed sign-in happens before any company is chosen; company_id is set when known.
 * - sign_in_failures: wrong passwords per account address; enough of them lock the account a while.
 */
export const security = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("security_events")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("at", "bigint", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("user_id", "text")
      .addColumn("company_id", "text")
      .addColumn("email", "text")
      .addColumn("ip", "text")
      .addColumn("detail", "text")
      .execute();
    await db.schema.createIndex("security_events_at").on("security_events").column("at").execute();
    await db.schema.createIndex("security_events_company").on("security_events").columns(["company_id", "at"]).execute();
    await db.schema.createIndex("security_events_user").on("security_events").columns(["user_id", "at"]).execute();
    await db.schema
      .createTable("sign_in_failures")
      .addColumn("email", "text", (c) => c.primaryKey())
      .addColumn("failures", "integer", (c) => c.notNull())
      .addColumn("first_at", "bigint", (c) => c.notNull())
      .addColumn("locked_until", "bigint")
      .execute();
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("sign_in_failures").ifExists().execute();
    await db.schema.dropTable("security_events").ifExists().execute();
  },
});
