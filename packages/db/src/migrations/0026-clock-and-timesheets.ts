import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Clock-in, absences and timesheets (ADR 0024). Clock-ins themselves are events (`clock.in`, `clock.out`,
 * `break.start`, `break.end`, `clock.corrected`), so there is no table for them.
 * - shift_absences: a manager marks a person's shift as cancelled by the person, a no-show, sick or other. It keeps
 *   the person, site, day and start so the mark outlives the shift; a sick day keeps no reason.
 * - timesheets: one person's week (Monday to Sunday): the person's remark, and, once approved, who approved it, when
 *   and a copy of the lines as they were then. A week without a row is open.
 */
const TABLES = ["shift_absences", "timesheets"];

export const clockAndTimesheets = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("shift_absences")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("shift_id", "text", (c) => c.references("shifts.id").onDelete("set null"))
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("start_min", "integer", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("marked_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addUniqueConstraint("shift_absences_one", ["staff_id", "day", "start_min"])
      .execute();
    await db.schema.createIndex("shift_absences_day").on("shift_absences").columns(["company_id", "day"]).execute();

    await db.schema
      .createTable("timesheets")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("week_start", "text", (c) => c.notNull())
      .addColumn("remark", "text")
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("approved_by", "text")
      .addColumn("approved_at", "bigint")
      .addColumn("lines", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addUniqueConstraint("timesheets_one", ["staff_id", "week_start"])
      .execute();
    await db.schema.createIndex("timesheets_week").on("timesheets").columns(["company_id", "week_start"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
