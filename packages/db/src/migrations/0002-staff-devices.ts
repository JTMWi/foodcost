import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

export const staffAndDevices = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("staff")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("user_id", "text")
      .addColumn("display_name", "text", (c) => c.notNull())
      .addColumn("email", "text")
      .addColumn("phone", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("staff_company").on("staff").column("company_id").execute();
    await db.schema.createIndex("staff_user").on("staff").columns(["company_id", "user_id"]).unique().execute();

    await db.schema
      .createTable("devices")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull().check(sql`kind in ('kds', 'pos', 'terminal', 'other')`))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("last_seen_at", "bigint")
      .addColumn("revoked_at", "bigint")
      .execute();
    await db.schema.createIndex("devices_site").on("devices").columns(["company_id", "site_id"]).execute();

    await db.schema
      .createTable("device_tokens")
      .addColumn("token_hash", "text", (c) => c.primaryKey())
      .addColumn("prefix", "text", (c) => c.notNull())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("device_id", "text", (c) => c.notNull().references("devices.id").onDelete("cascade"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("revoked_at", "bigint")
      .execute();

    if (kind === "postgres") for (const t of ["staff", "devices"]) await enableCompanyIsolation(db, t);
  },

  async down(db: Kysely<any>) {
    for (const t of ["device_tokens", "devices", "staff"]) await db.schema.dropTable(t).ifExists().execute();
  },
});
