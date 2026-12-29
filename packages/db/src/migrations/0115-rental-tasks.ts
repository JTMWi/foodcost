import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Rental shift tasks (ADR 0044, phase 5). A booking remembers the tasks made from it by a button (`task_ids`: a JSON list of task
 * assignment ids, plain data) and when, so a second press makes nothing.
 */
export const rentalTasks = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("rental_bookings").addColumn("tasks_made_at", "bigint").execute();
    await db.schema.alterTable("rental_bookings").addColumn("task_ids", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("rental_bookings").dropColumn("task_ids").execute();
    await db.schema.alterTable("rental_bookings").dropColumn("tasks_made_at").execute();
  },
});
