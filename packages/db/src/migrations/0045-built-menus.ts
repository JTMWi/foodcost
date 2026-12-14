import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Built menus (ADR 0029, phase 6). `menus`: a named menu (Lunch, Dinner) with its look (style, theme, brand colour, fonts) and which
 * categories of the live menu it shows. `menu_schedules`: a named week plan that picks a menu by weekday and time, and what a screen
 * shows outside every window. A screen's config names a menu or a schedule. The business's one logo is a company setting.
 */
export const builtMenus = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("menus")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("channel", "text", (c) => c.notNull().defaultTo("dine_in"))
      .addColumn("categories", "text", (c) => c.notNull().defaultTo("[]"))
      .addColumn("look", "text", (c) => c.notNull().defaultTo("{}"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("menus_company").on("menus").columns(["company_id", "name"]).execute();
    await db.schema
      .createTable("menu_schedules")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("entries", "text", (c) => c.notNull().defaultTo("[]"))
      .addColumn("outside", "text", (c) => c.notNull().defaultTo("{}"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("menu_schedules_company").on("menu_schedules").columns(["company_id", "name"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "menus");
      await enableCompanyIsolation(db, "menu_schedules");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("menu_schedules").ifExists().execute();
    await db.schema.dropTable("menus").ifExists().execute();
  },
});
