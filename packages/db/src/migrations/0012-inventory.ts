import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * The inventory app, phase 1.
 * - ingredients.kind: "food" or "supply" (cleaning products, packaging, takeaway cups). A supply has
 *   a vendor, a price and a stock count like food, but recipes can't use it.
 * - stock_items.pack_name / pack_size: how the item is bought and counted ("case" of 6 l), so a
 *   count can be "3 cases + 2 l". pack_size is in the item's own unit.
 * Stocktakes need no table: starting, finishing and cancelling one are events, and each count
 * names its stocktake (ADR 0009).
 */
export const inventory = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .alterTable("ingredients")
      .addColumn("kind", "text", (c) => c.notNull().defaultTo("food"))
      .execute();
    await db.schema.alterTable("stock_items").addColumn("pack_name", "text").execute();
    await db.schema.alterTable("stock_items").addColumn("pack_size", real).execute();
    // Stocktakes and offline counts look events up by site and type.
    await db.schema.createIndex("events_site_type").on("events").columns(["company_id", "site_id", "type", "recorded_at"]).execute();
  },

  async down(db: Kysely<any>) {
    await db.schema.dropIndex("events_site_type").ifExists().execute();
    await db.schema.alterTable("stock_items").dropColumn("pack_size").execute();
    await db.schema.alterTable("stock_items").dropColumn("pack_name").execute();
    await db.schema.alterTable("ingredients").dropColumn("kind").execute();
  },
});
