import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Food safety, temperature checks (John, 1 Jan 2027): `temp_points` are the things a business measures (a fridge, a freezer, hot food on
 * hold) with their limits and how often they are checked; `temp_readings` are what was measured, typed by a person or sent by a sensor
 * (`source`, `device_id`), and may be corrected (`previous_celsius` keeps the first figure); `temp_issues` are the readings that were out of
 * limit, with what was done about them. An issue keeps its own figure and time, so the reading may be removed after the retention time.
 */
export const foodSafety = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("temp_points")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("min_c", "double precision")
      .addColumn("max_c", "double precision")
      .addColumn("checks_per_day", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("temp_points_name").on("temp_points").columns(["company_id", "site_id", "name_key"]).unique().execute();
    await db.schema
      .createTable("temp_readings")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("point_id", "text", (c) => c.notNull().references("temp_points.id").onDelete("cascade"))
      .addColumn("celsius", "double precision", (c) => c.notNull())
      .addColumn("at", "bigint", (c) => c.notNull())
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("source", "text", (c) => c.notNull().defaultTo("typed"))
      .addColumn("device_id", "text")
      .addColumn("user_id", "text")
      .addColumn("note", "text")
      .addColumn("out_of_range", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("previous_celsius", "double precision")
      .addColumn("edited_at", "bigint")
      .addColumn("edited_by", "text")
      .addColumn("recorded_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("temp_readings_point").on("temp_readings").columns(["company_id", "point_id", "at"]).execute();
    await db.schema.createIndex("temp_readings_day").on("temp_readings").columns(["company_id", "day"]).execute();
    await db.schema
      .createTable("temp_issues")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("point_id", "text", (c) => c.notNull().references("temp_points.id").onDelete("cascade"))
      .addColumn("reading_id", "text")
      .addColumn("celsius", "double precision", (c) => c.notNull())
      .addColumn("reading_at", "bigint", (c) => c.notNull())
      .addColumn("opened_at", "bigint", (c) => c.notNull())
      .addColumn("action", "text")
      .addColumn("closed_at", "bigint")
      .addColumn("closed_by", "text")
      .execute();
    await db.schema.createIndex("temp_issues_open").on("temp_issues").columns(["company_id", "closed_at"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "temp_points");
      await enableCompanyIsolation(db, "temp_readings");
      await enableCompanyIsolation(db, "temp_issues");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("temp_issues").ifExists().execute();
    await db.schema.dropTable("temp_readings").ifExists().execute();
    await db.schema.dropTable("temp_points").ifExists().execute();
  },
});
