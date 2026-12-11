import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/** Vendors, ingredient groups, ingredients with their pack price, recipes and recipe lines. */
export const catalogAndRecipes = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");

    await db.schema
      .createTable("vendors")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("contact", "text")
      .addColumn("notes", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("vendors_company").on("vendors").column("company_id").execute();

    await db.schema
      .createTable("ingredient_groups")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("default_ingredient_id", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("groups_name").on("ingredient_groups").columns(["company_id", "name_key"]).unique().execute();

    await db.schema
      .createTable("ingredients")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("category", "text")
      .addColumn("group_id", "text", (c) => c.references("ingredient_groups.id").onDelete("set null"))
      .addColumn("vendor_id", "text", (c) => c.references("vendors.id").onDelete("set null"))
      .addColumn("sku", "text")
      .addColumn("pack_price_cents", "integer")
      .addColumn("pack_qty", real)
      .addColumn("pack_unit", "text")
      .addColumn("allergens", "text")
      .addColumn("may_contain", "text")
      .addColumn("diet", "text")
      .addColumn("nutrition", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ingredients_name").on("ingredients").columns(["company_id", "name_key"]).unique().execute();
    await db.schema.createIndex("ingredients_group").on("ingredients").columns(["company_id", "group_id"]).execute();

    await db.schema
      .createTable("recipes")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("servings", real, (c) => c.notNull().defaultTo(1))
      .addColumn("steps", "text")
      .addColumn("source", "text")
      .addColumn("reference_nutrition", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("recipes_company").on("recipes").column("company_id").execute();

    await db.schema
      .createTable("recipe_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("recipe_id", "text", (c) => c.notNull().references("recipes.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("ingredient_id", "text", (c) => c.references("ingredients.id"))
      .addColumn("group_id", "text", (c) => c.references("ingredient_groups.id"))
      .addColumn("sub_recipe_id", "text", (c) => c.references("recipes.id"))
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("unit", "text", (c) => c.notNull())
      .addColumn("yield_percent", real)
      .addColumn("note", "text")
      .addCheckConstraint(
        "recipe_line_one_target",
        sql`(case when ingredient_id is null then 0 else 1 end) + (case when group_id is null then 0 else 1 end) + (case when sub_recipe_id is null then 0 else 1 end) = 1`,
      )
      .execute();
    await db.schema.createIndex("recipe_lines_recipe").on("recipe_lines").columns(["company_id", "recipe_id", "position"]).execute();
    await db.schema.createIndex("recipe_lines_ingredient").on("recipe_lines").columns(["company_id", "ingredient_id"]).execute();
    await db.schema.createIndex("recipe_lines_sub").on("recipe_lines").columns(["company_id", "sub_recipe_id"]).execute();

    if (kind === "postgres") {
      for (const t of ["vendors", "ingredient_groups", "ingredients", "recipes", "recipe_lines"]) await enableCompanyIsolation(db, t);
    }
  },

  async down(db: Kysely<any>) {
    for (const t of ["recipe_lines", "recipes", "ingredients", "ingredient_groups", "vendors"])
      await db.schema.dropTable(t).ifExists().execute();
  },
});
