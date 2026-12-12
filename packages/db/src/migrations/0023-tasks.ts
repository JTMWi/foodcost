import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Tasks, an add-on of shift planning (ADR 0022):
 * - tasks: the standard tasks of a business: a title, instructions, how long it takes, and the lowest level that
 *   sees it (staff, cook, chef, manager, owner). Archived when it was given out and then taken off the list.
 * - task_steps: the steps of a task, in order; each is ticked when it is done.
 * - task_media: a picture or a short video that goes with a task (bytes in the database, type read from the bytes).
 * - task_assignments: a task given for a day: to a person, to a shift, or to whoever of the level is there.
 *   `done_steps` is the ids of the steps ticked (JSON); `completed_at` and `completed_by` say who finished it.
 *   `clock_out_confirmed_at` is kept for clock-in (Phase 4): the person said at clock-out that it was carried out.
 */
const TABLES = ["tasks", "task_steps", "task_media", "task_assignments"];

export const tasks = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("tasks")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("title", "text", (c) => c.notNull())
      .addColumn("instructions", "text")
      .addColumn("level", "text", (c) => c.notNull().defaultTo("staff"))
      .addColumn("minutes", "integer")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("tasks_company").on("tasks").column("company_id").execute();

    await db.schema
      .createTable("task_steps")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("task_id", "text", (c) => c.notNull().references("tasks.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("text", "text", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("task_steps_task").on("task_steps").columns(["company_id", "task_id"]).execute();

    const bytes = kind === "postgres" ? "bytea" : "blob";
    await db.schema
      .createTable("task_media")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("task_id", "text", (c) => c.notNull().references("tasks.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("mime", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("data", bytes, (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("task_media_task").on("task_media").columns(["company_id", "task_id"]).execute();

    await db.schema
      .createTable("task_assignments")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("task_id", "text", (c) => c.notNull().references("tasks.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("shift_id", "text", (c) => c.references("shifts.id").onDelete("set null"))
      .addColumn("staff_id", "text", (c) => c.references("staff.id").onDelete("set null"))
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("start_min", "integer")
      .addColumn("note", "text")
      .addColumn("done_steps", "text", (c) => c.notNull().defaultTo("[]"))
      .addColumn("completed_at", "bigint")
      .addColumn("completed_by", "text")
      .addColumn("clock_out_confirmed_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("task_assignments_day").on("task_assignments").columns(["company_id", "day"]).execute();
    await db.schema.createIndex("task_assignments_shift").on("task_assignments").columns(["company_id", "shift_id"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
