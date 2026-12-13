import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A production plan can be given to a person (ADR 0031, phase 2): who it is for, and the task given for it. Both are plain data: the
 * tasks package is not a dependency of stock, and the task is made and removed by the route that gives the plan.
 */
export const planPerson = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("production_plans").addColumn("staff_id", "text").execute();
    await db.schema.alterTable("production_plans").addColumn("assignment_id", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("production_plans").dropColumn("assignment_id").execute();
    await db.schema.alterTable("production_plans").dropColumn("staff_id").execute();
  },
});
