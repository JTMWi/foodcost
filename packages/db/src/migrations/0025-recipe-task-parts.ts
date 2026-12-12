import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A recipe planned over time (ADR 0022, stage 3): a task made from a recipe can cover only some of its steps, the ones
 * from `recipe_from_step` to `recipe_to_step` (both counted from 0, both null for the whole recipe), so the part
 * before a long rest and the part after it are two tasks, started at different times.
 */
export const recipeTaskParts = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("tasks").addColumn("recipe_from_step", "integer").execute();
    await db.schema.alterTable("tasks").addColumn("recipe_to_step", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("tasks").dropColumn("recipe_to_step").execute();
    await db.schema.alterTable("tasks").dropColumn("recipe_from_step").execute();
  },
});
