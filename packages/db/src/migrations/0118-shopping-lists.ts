import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Saved shopping lists (John, 29 Dec, meal planner phase 4): a list made from a week of the meal plan and kept, with a note, so that a shopper can
 * open it, tick off what was bought and change the amount actually bought. `bought` is what has gone into stock so far for the line (a tick or a
 * change moves the difference as a delivery). Ingredient and place are plain data (no foreign key) so a list outlives what it names.
 */
export const shoppingLists = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("shopping_lists")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("from_day", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("location_id", "text")
      .addColumn("status", "text", (c) => c.notNull().defaultTo("open"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("done_at", "bigint")
      .execute();
    await db.schema.createIndex("shopping_lists_site").on("shopping_lists").columns(["company_id", "site_id", "created_at"]).execute();
    await db.schema
      .createTable("shopping_list_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("list_id", "text", (c) => c.notNull().references("shopping_lists.id").onDelete("cascade"))
      .addColumn("ingredient_id", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("vendor_name", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("group_name", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("unit", "text", (c) => c.notNull())
      .addColumn("need", "double precision", (c) => c.notNull())
      .addColumn("pack_text", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("step", "double precision", (c) => c.notNull().defaultTo(1))
      .addColumn("bought", "double precision", (c) => c.notNull().defaultTo(0))
      .addColumn("note", "text")
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("shopping_list_lines_list").on("shopping_list_lines").columns(["company_id", "list_id"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "shopping_lists");
      await enableCompanyIsolation(db, "shopping_list_lines");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("shopping_list_lines").ifExists().execute();
    await db.schema.dropTable("shopping_lists").ifExists().execute();
  },
});
