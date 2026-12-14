import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Orders in the kitchen before a till sends them (ADR 0029, amendment "orders, courses and the timer"): front of house books several
 * dishes as one order (a table or a name, no prices); a kitchen display accepts it with a tap and marks its dishes done. A dish gets a
 * course (starter, main course, ...) and the minutes it takes to plate, so a station can see what the other stations still need for
 * the same course. An order line keeps the name, course, station and minutes as they were when it was booked.
 */
export const kitchenOrders = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema.alterTable("menu_items").addColumn("course", "text").execute();
    await db.schema.alterTable("menu_items").addColumn("plate_minutes", "integer").execute();
    await db.schema
      .createTable("kitchen_orders")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("label", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("closed_at", "bigint")
      .execute();
    await db.schema.createIndex("kitchen_orders_open").on("kitchen_orders").columns(["company_id", "site_id", "closed_at"]).execute();
    await db.schema
      .createTable("kitchen_order_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("order_id", "text", (c) => c.notNull().references("kitchen_orders.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("menu_item_id", "text")
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("course", "text")
      .addColumn("station_id", "text")
      .addColumn("plate_minutes", "integer")
      .addColumn("accepted_at", "bigint")
      .addColumn("done_at", "bigint")
      .addColumn("removed_at", "bigint")
      .execute();
    await db.schema.createIndex("kitchen_order_lines_order").on("kitchen_order_lines").columns(["order_id"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "kitchen_orders");
      await enableCompanyIsolation(db, "kitchen_order_lines");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("kitchen_order_lines").ifExists().execute();
    await db.schema.dropTable("kitchen_orders").ifExists().execute();
    await db.schema.alterTable("menu_items").dropColumn("plate_minutes").execute();
    await db.schema.alterTable("menu_items").dropColumn("course").execute();
  },
});
