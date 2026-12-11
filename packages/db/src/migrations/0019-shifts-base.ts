import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * The base for shift planning (ADR 0017).
 * - positions: what a shift needs and a person can do; staff_positions: who can do what.
 * - employment_contracts.via_agency: the person comes through an agency (planned here, declared by the agency);
 *   employment_contracts.variable_roster: a roster that changes from week to week.
 * - sites.opening_hours: when the site is open, as JSON per weekday.
 */
export const shiftsBase = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("positions")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("positions_company").on("positions").column("company_id").execute();

    await db.schema
      .createTable("staff_positions")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("position_id", "text", (c) => c.notNull().references("positions.id").onDelete("cascade"))
      .execute();
    await db.schema.createIndex("staff_positions_staff").on("staff_positions").columns(["company_id", "staff_id"]).execute();

    await db.schema
      .alterTable("employment_contracts")
      .addColumn("via_agency", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema
      .alterTable("employment_contracts")
      .addColumn("variable_roster", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.alterTable("sites").addColumn("opening_hours", "text").execute();

    if (kind === "postgres") for (const t of ["positions", "staff_positions"]) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("sites").dropColumn("opening_hours").execute();
    await db.schema.alterTable("employment_contracts").dropColumn("variable_roster").execute();
    await db.schema.alterTable("employment_contracts").dropColumn("via_agency").execute();
    for (const t of ["staff_positions", "positions"]) await db.schema.dropTable(t).ifExists().execute();
  },
});
