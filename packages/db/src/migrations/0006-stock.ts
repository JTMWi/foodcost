import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Stock: storage locations per site (walk-in cooler, freezer, dry store,
 * bar), the ingredients a site keeps track of with a minimum, and the current
 * quantity per location. Every count is also written to the append-only
 * events table (stock.counted), so the history of counts can't be changed.
 */
export const stock = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");

    await db.schema
      .createTable("stock_locations")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("stock_locations_name")
      .on("stock_locations")
      .columns(["company_id", "site_id", "name_key"])
      .unique()
      .execute();

    await db.schema
      .createTable("stock_items")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("ingredient_id", "text", (c) => c.notNull().references("ingredients.id").onDelete("cascade"))
      .addColumn("unit", "text", (c) => c.notNull())
      .addColumn("min_qty", real)
      .addColumn("step", real, (c) => c.notNull().defaultTo(1))
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("stock_items_ingredient")
      .on("stock_items")
      .columns(["company_id", "site_id", "ingredient_id"])
      .unique()
      .execute();

    await db.schema
      .createTable("stock_levels")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("stock_item_id", "text", (c) => c.notNull().references("stock_items.id").onDelete("cascade"))
      .addColumn("location_id", "text", (c) => c.notNull().references("stock_locations.id").onDelete("cascade"))
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("counted_at", "bigint")
      .addColumn("counted_by", "text")
      .execute();
    await db.schema
      .createIndex("stock_levels_place")
      .on("stock_levels")
      .columns(["company_id", "stock_item_id", "location_id"])
      .unique()
      .execute();

    if (kind === "postgres") {
      for (const t of ["stock_locations", "stock_items", "stock_levels"]) await enableCompanyIsolation(db, t);
    }
  },

  async down(db: Kysely<any>) {
    for (const t of ["stock_levels", "stock_items", "stock_locations"]) await db.schema.dropTable(t).ifExists().execute();
  },
});
