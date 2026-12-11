import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Menu items: what a guest buys, separate from recipes (ADR 0002). A price
 * and VAT rate per sales channel, a food cost target, a kitchen station, and
 * components that are recipes (a number of servings) or ingredients.
 */
export const menu = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");

    await db.schema
      .createTable("menu_items")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("category", "text")
      .addColumn("station_id", "text", (c) => c.references("stations.id").onDelete("set null"))
      .addColumn("target_food_cost_percent", real)
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("menu_items_name").on("menu_items").columns(["company_id", "name_key"]).unique().execute();

    await db.schema
      .createTable("menu_item_prices")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("menu_item_id", "text", (c) => c.notNull().references("menu_items.id").onDelete("cascade"))
      .addColumn("channel", "text", (c) => c.notNull().check(sql`channel in ('dine_in', 'takeaway', 'delivery')`))
      .addColumn("price_cents", "integer", (c) => c.notNull())
      .addColumn("vat_percent", real, (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("menu_item_prices_channel")
      .on("menu_item_prices")
      .columns(["company_id", "menu_item_id", "channel"])
      .unique()
      .execute();

    await db.schema
      .createTable("menu_item_components")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("menu_item_id", "text", (c) => c.notNull().references("menu_items.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("recipe_id", "text", (c) => c.references("recipes.id"))
      .addColumn("ingredient_id", "text", (c) => c.references("ingredients.id"))
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("unit", "text", (c) => c.notNull())
      .addCheckConstraint(
        "menu_component_one_target",
        sql`(case when recipe_id is null then 0 else 1 end) + (case when ingredient_id is null then 0 else 1 end) = 1`,
      )
      .execute();
    await db.schema
      .createIndex("menu_item_components_item")
      .on("menu_item_components")
      .columns(["company_id", "menu_item_id", "position"])
      .execute();
    await db.schema.createIndex("menu_item_components_recipe").on("menu_item_components").columns(["company_id", "recipe_id"]).execute();
    await db.schema
      .createIndex("menu_item_components_ingredient")
      .on("menu_item_components")
      .columns(["company_id", "ingredient_id"])
      .execute();

    if (kind === "postgres") {
      for (const t of ["menu_items", "menu_item_prices", "menu_item_components"]) await enableCompanyIsolation(db, t);
    }
  },

  async down(db: Kysely<any>) {
    for (const t of ["menu_item_components", "menu_item_prices", "menu_items"]) await db.schema.dropTable(t).ifExists().execute();
  },
});
