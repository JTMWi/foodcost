import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A production plan can make several tasks (ADR 0031, phase 7): the recipe split into parts, each given to a person on a day and time.
 * The parts are plain data (JSON text, like `assignment_id` before it): stock does not know tasks, and the route that gives plans is
 * the one place that reads and writes them. Null: no tasks were asked for in this way.
 */
export const planTaskParts = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("production_plans").addColumn("task_parts", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("production_plans").dropColumn("task_parts").execute();
  },
});
