import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * What one person chose for themselves in one business (ADR 0028): whether to see nutrition on recipes. One row per
 * person, business and key; a person with no row has not chosen. Not in the backup: a person's login is not in it either.
 */
export const personSettings = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("person_settings")
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("key", "text", (c) => c.notNull())
      .addColumn("value", "text", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .addPrimaryKeyConstraint("person_settings_pk", ["company_id", "user_id", "key"])
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "person_settings");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("person_settings").ifExists().execute();
  },
});
