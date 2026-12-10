import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The inventory app, ordering (ADR 0009).
 * - stock_items.par_qty: "order up to", next to the minimum (the point to order at).
 * - purchase_orders: one order to one supplier for one site. Status draft → ordered → received
 *   (or cancelled). `sent_via` says how it went out: "manual" today (shared, printed or
 *   downloaded); a later sender, such as email, only adds a value.
 * - purchase_order_lines: packs ordered in the supplier's pack, with the pack price at the time,
 *   and how many packs have come in so far. Receiving writes stock.received events.
 */
export const ordering = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema.alterTable("stock_items").addColumn("par_qty", real).execute();
    await db.schema
      .createTable("purchase_orders")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("vendor_id", "text", (c) => c.references("vendors.id").onDelete("set null"))
      .addColumn("vendor_name", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("status", "text", (c) => c.notNull().defaultTo("draft"))
      .addColumn("note", "text")
      .addColumn("sent_via", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("ordered_at", "bigint")
      .addColumn("ordered_by", "text")
      .addColumn("closed_at", "bigint")
      .addColumn("closed_by", "text")
      .execute();
    await db.schema
      .createIndex("purchase_orders_company_site")
      .on("purchase_orders")
      .columns(["company_id", "site_id", "created_at"])
      .execute();
    await db.schema
      .createTable("purchase_order_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("order_id", "text", (c) => c.notNull().references("purchase_orders.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("ingredient_id", "text", (c) => c.notNull().references("ingredients.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("sku", "text")
      .addColumn("packs", real, (c) => c.notNull())
      .addColumn("pack_qty", real, (c) => c.notNull())
      .addColumn("pack_unit", "text", (c) => c.notNull())
      .addColumn("pack_price_cents", "integer")
      .addColumn("received_packs", real, (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .createIndex("purchase_order_lines_order")
      .on("purchase_order_lines")
      .columns(["company_id", "order_id", "position"])
      .execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "purchase_orders");
      await enableCompanyIsolation(db, "purchase_order_lines");
    }
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("purchase_order_lines").ifExists().execute();
    await db.schema.dropTable("purchase_orders").ifExists().execute();
    await db.schema.alterTable("stock_items").dropColumn("par_qty").execute();
  },
});
