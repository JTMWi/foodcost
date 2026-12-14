import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Paired screens (ADR 0029, phase 2). A device gets a `mode` (menu, display, clock, other; a kitchen display is kind "kds")
 * and a `config` (JSON, what that mode needs); the `kind` column and its check stay as they were, so nothing is rebuilt.
 * `device_pairings`: a screen that is not paired yet shows a code; an owner types it in the back office, which makes the
 * device and leaves its token here until the screen collects it (15 minutes at most). No company until it is claimed, so
 * the table is shared (looked up by code or by secret), like `device_tokens`. Only hashes of the code and the secret are kept.
 */
export const screens = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("devices").addColumn("mode", "text").execute();
    await db.schema.alterTable("devices").addColumn("config", "text").execute();
    await db.schema
      .createTable("device_pairings")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("code_hash", "text", (c) => c.notNull().unique())
      .addColumn("secret_hash", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("expires_at", "bigint", (c) => c.notNull())
      .addColumn("company_id", "text")
      .addColumn("device_id", "text")
      .addColumn("token", "text")
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("device_pairings").ifExists().execute();
    await db.schema.alterTable("devices").dropColumn("config").execute();
    await db.schema.alterTable("devices").dropColumn("mode").execute();
  },
});
