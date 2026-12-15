import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Correcting an order from the kitchen (ADR 0029, amendment "correct, wait and out of stock"): a dish has a list of add-ons (a name,
 * an ingredient and an amount) that can be put on or taken off an order line; a line carries the add-ons chosen for it, the minutes
 * of extra wait the kitchen added, and when the kitchen said the dish is out of stock. What the kitchen says about an order is a
 * notice for the person who booked it, and for the others who book orders when it is not confirmed in time.
 */
export const orderCorrections = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").addColumn("addons", "text").execute();
    await db.schema.alterTable("kitchen_order_lines").addColumn("addons", "text").execute();
    await db.schema.alterTable("kitchen_order_lines").addColumn("extra_minutes", "integer").execute();
    await db.schema.alterTable("kitchen_order_lines").addColumn("out_at", "bigint").execute();
    await db.schema
      .createTable("kitchen_order_notices")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("order_id", "text", (c) => c.notNull().references("kitchen_orders.id").onDelete("cascade"))
      .addColumn("line_id", "text")
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("label", "text", (c) => c.notNull())
      .addColumn("dish", "text", (c) => c.notNull())
      .addColumn("minutes", "integer")
      .addColumn("for_user", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("seen_at", "bigint")
      .addColumn("seen_by", "text")
      .execute();
    await db.schema.createIndex("kitchen_order_notices_open").on("kitchen_order_notices").columns(["company_id", "seen_at"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "kitchen_order_notices");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("kitchen_order_notices").ifExists().execute();
    for (const c of ["out_at", "extra_minutes", "addons"]) await db.schema.alterTable("kitchen_order_lines").dropColumn(c).execute();
    await db.schema.alterTable("menu_items").dropColumn("addons").execute();
  },
});
