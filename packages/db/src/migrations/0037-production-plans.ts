import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Production plans (ADR 0031): "make this recipe, this many servings, at this site on this day". An open plan is demand: the order
 * suggestions count what it uses, so what is short is ordered together with what is low. Nothing here moves stock.
 */
export const productionPlans = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("production_plans")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("recipe_id", "text", (c) => c.notNull().references("recipes.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("servings", real, (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull().defaultTo("planned"))
      .addColumn("note", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("closed_at", "bigint")
      .execute();
    await db.schema.createIndex("production_plans_site_day").on("production_plans").columns(["company_id", "site_id", "day"]).execute();
    await db.schema.createIndex("production_plans_recipe").on("production_plans").columns(["company_id", "recipe_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "production_plans");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("production_plans").ifExists().execute();
  },
});
