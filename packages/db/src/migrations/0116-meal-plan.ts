import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The meal plan (John, 29 Dec): the meals a business cooks, by site, day and meal. `meal_slots` are the meals of a business (Lunch and Dinner to start,
 * own names allowed); `meal_plan_entries` are what is planned in one: a recipe or a plain note, with the servings. A recipe is plain data, so an entry
 * of a recipe that was deleted keeps its words. Nothing is ordered, made or booked by the plan itself.
 */
export const mealPlan = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("meal_slots")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("name_key", "text", (c) => c.notNull())
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.createIndex("meal_slots_name").on("meal_slots").columns(["company_id", "name_key"]).unique().execute();
    await db.schema
      .createTable("meal_plan_entries")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("slot_id", "text", (c) => c.notNull().references("meal_slots.id").onDelete("cascade"))
      .addColumn("recipe_id", "text", (c) => c.references("recipes.id").onDelete("set null"))
      .addColumn("note", "text")
      .addColumn("servings", "double precision", (c) => c.notNull().defaultTo(1))
      .addColumn("position", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("meal_plan_entries_day").on("meal_plan_entries").columns(["company_id", "site_id", "day"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "meal_slots");
      await enableCompanyIsolation(db, "meal_plan_entries");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("meal_plan_entries").ifExists().execute();
    await db.schema.dropTable("meal_slots").ifExists().execute();
  },
});
