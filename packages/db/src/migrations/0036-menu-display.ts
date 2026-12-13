import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * What a menu display needs on a menu item (ADR 0029, phase 2): a description written for guests, a switch that keeps the item
 * off the display, and "sold out", which the display shows as such. Existing items have no description, show on the display and
 * are not sold out.
 */
export const menuDisplay = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").addColumn("customer_description", "text").execute();
    await db.schema
      .alterTable("menu_items")
      .addColumn("hidden_from_display", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .alterTable("menu_items")
      .addColumn("sold_out", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").dropColumn("sold_out").execute();
    await db.schema.alterTable("menu_items").dropColumn("hidden_from_display").execute();
    await db.schema.alterTable("menu_items").dropColumn("customer_description").execute();
  },
});
