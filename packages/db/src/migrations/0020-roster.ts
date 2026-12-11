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
 */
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

    if (kind === "postgres") for (const t of ["shift_series", "shifts"]) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of ["shifts", "shift_series"]) await db.schema.dropTable(t).ifExists().execute();
  },
});
