import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The floor plan (ADR 0037, phase 1): zones (a terrace, a bar, the main room) and tables with their seats, per site. One table model
 * for reservations now and for table service later. The place of a table on the plan is a fraction of the room in thousandths
 * (`x`, `y`, `w`, `h`: 0 to 1000), never pixels, so the plan draws at any size. A zone or a table that something names is archived, not deleted.
 */
export const floorPlan = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("floor_zones")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .execute();
    await db.schema.createIndex("floor_zones_site").on("floor_zones").columns(["company_id", "site_id"]).execute();

    await db.schema
      .createTable("floor_tables")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("zone_id", "text", (c) => c.references("floor_zones.id"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("seats", "integer", (c) => c.notNull())
      .addColumn("min_party", "integer")
      .addColumn("shape", "text", (c) => c.notNull().defaultTo("square"))
      .addColumn("x", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("y", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("w", "integer", (c) => c.notNull().defaultTo(80))
      .addColumn("h", "integer", (c) => c.notNull().defaultTo(80))
      .addColumn("combinable", "integer", (c) => c.notNull().defaultTo(1))
      .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .execute();
    await db.schema.createIndex("floor_tables_site").on("floor_tables").columns(["company_id", "site_id"]).execute();

    if (kind === "postgres") {
      await enableCompanyIsolation(db, "floor_zones");
      await enableCompanyIsolation(db, "floor_tables");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("floor_tables").ifExists().execute();
    await db.schema.dropTable("floor_zones").ifExists().execute();
  },
});
