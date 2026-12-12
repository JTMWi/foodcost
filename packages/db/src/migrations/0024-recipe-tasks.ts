import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Tasks made from a recipe (ADR 0022, stage 2): `tasks.recipe_id` is the plain id of the recipe a task was made from
 * (no foreign key: shift planning runs without food costing, and a recipe can be deleted). The minutes of a task made
 * from a recipe are its hands-on minutes plus 10 %, worked out by the server when the task is made or refreshed.
 */
export const recipeTasks = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("tasks").addColumn("recipe_id", "text").execute();
    await db.schema.createIndex("tasks_recipe").on("tasks").columns(["company_id", "recipe_id"]).execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.dropIndex("tasks_recipe").ifExists().execute();
    await db.schema.alterTable("tasks").dropColumn("recipe_id").execute();
  },
});
