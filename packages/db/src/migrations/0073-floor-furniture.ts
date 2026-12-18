import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Floor plan furniture and zone outlines (ADR 0037, phase 1c): a zone can have an outline (`floor_zones.area`, a JSON list of `[x, y]` in
 * thousandths of the room; null = none, the zone is only a list of tables), and the plan can hold furniture (`floor_items`: a bench, a bar, a
 * plant, a door... from a fixed list, placed, resized and turned but never reshaped, and never bookable).
 */
export const floorFurniture = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("floor_zones").addColumn("area", "text").execute();
    await db.schema
      .createTable("floor_items")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("x", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("y", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("w", "integer", (c) => c.notNull().defaultTo(100))
      .addColumn("h", "integer", (c) => c.notNull().defaultTo(100))
      .addColumn("rotation", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .execute();
    await db.schema.createIndex("floor_items_site").on("floor_items").columns(["company_id", "site_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "floor_items");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("floor_items").ifExists().execute();
    await db.schema.alterTable("floor_zones").dropColumn("area").execute();
  },
});
