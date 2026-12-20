import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The kitchen plan (ADR 0037, amendment "the kitchen plan"): a site has a second plan beside the dining room. Walls and furniture say which
 * room they are in (`room`: "dining", as before, or "kitchen"), and `floor_marks` places a kitchen station or a stock location on the
 * kitchen plan: a box in thousandths of the room, `rotation` in degrees, linked to exactly one station or stock location. The link lives
 * in the mark and the station or location tables are not touched, so the Stock app's model stays as it was.
 */
export const floorKitchen = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("floor_walls")
      .addColumn("room", "text", (c) => c.notNull().defaultTo("dining"))
      .execute();
    await db.schema
      .alterTable("floor_items")
      .addColumn("room", "text", (c) => c.notNull().defaultTo("dining"))
      .execute();
    await db.schema
      .createTable("floor_marks")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("station_id", "text", (c) => c.references("stations.id").onDelete("cascade"))
      .addColumn("location_id", "text", (c) => c.references("stock_locations.id").onDelete("cascade"))
      .addColumn("x", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("y", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("w", "integer", (c) => c.notNull().defaultTo(120))
      .addColumn("h", "integer", (c) => c.notNull().defaultTo(80))
      .addColumn("rotation", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .execute();
    await db.schema.createIndex("floor_marks_site").on("floor_marks").columns(["company_id", "site_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "floor_marks");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("floor_marks").ifExists().execute();
    await db.schema.alterTable("floor_items").dropColumn("room").execute();
    await db.schema.alterTable("floor_walls").dropColumn("room").execute();
  },
});
