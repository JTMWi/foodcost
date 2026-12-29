import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Meal plan, phase 2 (John, 29 Dec): the button that turns a week of the meal plan into planned batches marks each entry it used with the plan it made,
 * so a second press makes nothing for it. Plain data (no foreign key): a plan that is deleted later leaves the mark, and the entry is not made again.
 */
export const mealPlanMade = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("meal_plan_entries").addColumn("plan_id", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("meal_plan_entries").dropColumn("plan_id").execute();
  },
});
