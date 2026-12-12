import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * What the new shift form keeps (ADR 0021):
 * - shifts.hide_end: 1 when staff are not shown when the shift ends (open-ended); planners still see it.
 * - shifts.available: 1 when staff may ask for the shift while nobody has it; 0 when only a planner fills it.
 * - roster_templates.kind: what a template covers: "day", "week" (all that existed) or "month".
 */
export const shiftForm = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("shifts")
      .addColumn("hide_end", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .alterTable("shifts")
      .addColumn("available", "integer", (c) => c.notNull().defaultTo(1))
      .execute();
    await db.schema
      .alterTable("roster_templates")
      .addColumn("kind", "text", (c) => c.notNull().defaultTo("week"))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("roster_templates").dropColumn("kind").execute();
    await db.schema.alterTable("shifts").dropColumn("available").execute();
    await db.schema.alterTable("shifts").dropColumn("hide_end").execute();
  },
});
