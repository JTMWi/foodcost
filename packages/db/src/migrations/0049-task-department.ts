import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A task can be given to a department instead of a person (front of house, back of house, or one the business adds). The department is
 * the id of an entry in the company setting `tasks.departments`; null: no department.
 */
export const taskDepartment = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("task_assignments").addColumn("department", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("task_assignments").dropColumn("department").execute();
  },
});
