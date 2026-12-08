import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Personal API tokens for /api/v1 (scripts, spreadsheets, other apps).
 * One belongs to one person in one company and acts with that person's role there, which is
 * looked up on every request. Only the token's SHA-256 is stored. Shared like device_tokens:
 * it is looked up by the token before the company is known; company_id is always set.
 */
export const apiTokens = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("api_tokens")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("token_hash", "text", (c) => c.notNull().unique())
      .addColumn("prefix", "text", (c) => c.notNull())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("scope", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("last_used_at", "bigint")
      .addColumn("expires_at", "bigint")
      .addColumn("revoked_at", "bigint")
      .execute();
    await db.schema.createIndex("api_tokens_company").on("api_tokens").columns(["company_id", "user_id"]).execute();
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("api_tokens").ifExists().execute();
  },
});
