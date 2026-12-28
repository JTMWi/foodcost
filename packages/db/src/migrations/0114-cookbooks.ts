import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Cookbooks: named shelves a business makes for its recipes (Beef, Soups, Stews...). A recipe may be on several, and a recipe on none is
 * simply "not in a cookbook". Nothing is made by default. Taking a cookbook away never takes a recipe away.
 */
export const cookbooks = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("cookbooks")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.createIndex("cookbooks_name").on("cookbooks").columns(["company_id", "name_key"]).unique().execute();
    await db.schema
      .createTable("cookbook_recipes")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("cookbook_id", "text", (c) => c.notNull().references("cookbooks.id").onDelete("cascade"))
      .addColumn("recipe_id", "text", (c) => c.notNull().references("recipes.id").onDelete("cascade"))
      .execute();
    await db.schema.createIndex("cookbook_recipes_one").on("cookbook_recipes").columns(["cookbook_id", "recipe_id"]).unique().execute();
    await db.schema.createIndex("cookbook_recipes_recipe").on("cookbook_recipes").columns(["company_id", "recipe_id"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "cookbooks");
      await enableCompanyIsolation(db, "cookbook_recipes");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("cookbook_recipes").ifExists().execute();
    await db.schema.dropTable("cookbooks").ifExists().execute();
  },
});
