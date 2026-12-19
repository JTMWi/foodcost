import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Tasks that come back by themselves (opening, closing and cleaning lists): a rule says which task, at which site, for which
 * department, how often (every day, on chosen weekdays, or on one day of the month) and from when to when. A timer makes the
 * day's task for each rule that is due; `last_made_day` is the last day it was made for, so a day is never made twice.
 */
export const taskRepeats = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("task_repeats")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("task_id", "text", (c) => c.notNull().references("tasks.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("department", "text")
      .addColumn("start_min", "integer")
      .addColumn("repeat", "text", (c) => c.notNull())
      .addColumn("weekdays", "text")
      .addColumn("month_day", "integer")
      .addColumn("starts_on", "text", (c) => c.notNull())
      .addColumn("until", "text")
      .addColumn("last_made_day", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("task_repeats_company").on("task_repeats").columns(["company_id", "site_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "task_repeats");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("task_repeats").ifExists().execute();
  },
});
