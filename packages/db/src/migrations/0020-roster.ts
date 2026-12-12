import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The roster (ADR 0017, ADR 0019): the working roster is a table people edit, with undo.
 * - shift_series: what a repeating shift repeats by; its shifts are rows of their own from the start.
 * - shifts: one person (or nobody yet) at one site on one day, from a minute of that day until another
 *   (past 1440 when it runs into the next day), in the site's own time. `told` is what staff were last told
 *   about this shift (JSON), null when it was never published; `removed` marks a published shift that goes
 *   away at the next publish.
 * - staffing_needs: how many people a site needs in a position on a weekday (0 Monday).
 * - roster_templates: a week of shifts kept under a name, as JSON, to lay over an empty week.
 * - availability: when a person can or can't work, on one day or every week on a weekday, all day or between two times.
 * - time_off: days off a person asked for, and the answer.
 * - shift_requests: a person asking for an open shift.
 * - sites.staff_see_colleagues: whether staff see each other's published shifts at that site.
 */
const TABLES = ["shift_series", "shifts", "staffing_needs", "roster_templates", "availability", "time_off", "shift_requests"];

export const roster = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("shift_series")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("every", "text", (c) => c.notNull())
      .addColumn("interval", "integer", (c) => c.notNull())
      .addColumn("starts_on", "text", (c) => c.notNull())
      .addColumn("ends_on", "text")
      .addColumn("count", "integer")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("shift_series_company").on("shift_series").column("company_id").execute();

    await db.schema
      .createTable("shifts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("position_id", "text", (c) => c.references("positions.id").onDelete("set null"))
      .addColumn("staff_id", "text", (c) => c.references("staff.id").onDelete("set null"))
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("start_min", "integer", (c) => c.notNull())
      .addColumn("end_min", "integer", (c) => c.notNull())
      .addColumn("break_min", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("note", "text")
      .addColumn("series_id", "text", (c) => c.references("shift_series.id").onDelete("set null"))
      .addColumn("told", "text")
      .addColumn("removed", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("shifts_company_day").on("shifts").columns(["company_id", "day"]).execute();
    await db.schema.createIndex("shifts_staff_day").on("shifts").columns(["company_id", "staff_id", "day"]).execute();

    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("staffing_needs")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("position_id", "text", (c) => c.notNull().references("positions.id").onDelete("cascade"))
      .addColumn("weekday", "integer", (c) => c.notNull())
      .addColumn("count", "integer", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addUniqueConstraint("staffing_needs_one", ["site_id", "position_id", "weekday"])
      .execute();
    await db.schema.createIndex("staffing_needs_company").on("staffing_needs").column("company_id").execute();

    await db.schema
      .createTable("roster_templates")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("shifts", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("roster_templates_company").on("roster_templates").column("company_id").execute();

    await db.schema
      .createTable("availability")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("day", "text")
      .addColumn("weekday", "integer")
      .addColumn("starts_on", "text")
      .addColumn("ends_on", "text")
      .addColumn("start_min", "integer")
      .addColumn("end_min", "integer")
      .addColumn("note", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("availability_staff").on("availability").columns(["company_id", "staff_id"]).execute();

    await db.schema
      .createTable("time_off")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("from_day", "text", (c) => c.notNull())
      .addColumn("to_day", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("answer", "text")
      .addColumn("decided_by", "text")
      .addColumn("decided_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("time_off_staff").on("time_off").columns(["company_id", "staff_id", "from_day"]).execute();

    await db.schema
      .createTable("shift_requests")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("shift_id", "text", (c) => c.notNull().references("shifts.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("decided_at", "bigint")
      .addUniqueConstraint("shift_requests_one", ["shift_id", "staff_id"])
      .execute();
    await db.schema.createIndex("shift_requests_company").on("shift_requests").column("company_id").execute();

    await db.schema
      .alterTable("sites")
      .addColumn("staff_see_colleagues", "integer", (c) => c.notNull().defaultTo(1))
      .execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("sites").dropColumn("staff_see_colleagues").execute();
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
