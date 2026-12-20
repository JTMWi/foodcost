import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * "My team" as a reach of a role (ADR 0036, phase 2b): `company_roles.plans_team` 1 lets the role plan for the people who
 * report to its holder (the manager links in `staff_managers` that carry the `plan` authority), whatever their positions.
 * Roles saved before this stay at 0.
 */
export const rolePlansTeam = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("company_roles")
      .addColumn("plans_team", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("company_roles").dropColumn("plans_team").execute();
  },
});
