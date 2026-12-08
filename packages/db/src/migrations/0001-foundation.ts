import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation, makeAppendOnly } from "./isolation.ts";

const COMPANY_TABLES = ["company_settings", "sites", "stations", "events"];

export const foundation = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("companies")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("slug", "text", (c) => c.notNull().unique())
      .addColumn("country", "text", (c) => c.notNull())
      .addColumn("currency", "text", (c) => c.notNull())
      .addColumn("prices_include_tax", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("enterprise_number", "text")
      .addColumn("employer_number", "text")
      .execute();
    // Better Auth (packages/auth) uses this table for its organizations and adds
    // its own columns to it: createdAt, logo, metadata.

    await db.schema
      .createTable("company_settings")
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("key", "text", (c) => c.notNull())
      .addColumn("value", "text", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .addPrimaryKeyConstraint("company_settings_pk", ["company_id", "key"])
      .execute();

    await db.schema
      .createTable("sites")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("time_zone", "text", (c) => c.notNull())
      .addColumn("establishment_number", "text")
      .addColumn("has_registered_till", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("business_day_starts_minute", "integer", (c) => c.notNull().defaultTo(300))
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("sites_company").on("sites").column("company_id").execute();

    await db.schema
      .createTable("stations")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .execute();
    await db.schema.createIndex("stations_site").on("stations").columns(["company_id", "site_id"]).execute();

    await db.schema
      .createTable("events")
      .addColumn("seq", kind === "postgres" ? "bigserial" : "integer", (c) =>
        kind === "postgres" ? c.primaryKey() : c.primaryKey().autoIncrement(),
      )
      .addColumn("id", "text", (c) => c.notNull().unique())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id"))
      .addColumn("site_id", "text", (c) => c.references("sites.id"))
      .addColumn("device_id", "text")
      .addColumn("device_seq", "bigint")
      .addColumn("user_id", "text")
      .addColumn("type", "text", (c) => c.notNull())
      .addColumn("business_date", "text")
      .addColumn("training", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("payload", "text", (c) => c.notNull())
      .addColumn("at", "bigint", (c) => c.notNull())
      .addColumn("recorded_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("events_company_type").on("events").columns(["company_id", "type", "seq"]).execute();
    await db.schema.createIndex("events_device").on("events").columns(["company_id", "device_id", "device_seq"]).execute();
    await makeAppendOnly(db, kind, "events");

    if (kind === "postgres") for (const t of COMPANY_TABLES) await enableCompanyIsolation(db, t);
  },

  async down(db: Kysely<any>) {
    for (const t of ["events", "stations", "sites", "company_settings", "companies"]) {
      await sql`drop table if exists ${sql.table(t)} cascade`.execute(db);
    }
    if (kind === "postgres") await sql`drop function if exists refuse_change()`.execute(db);
  },
});
