import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Whom a role may plan shifts for (ADR 0027, phase 3). Three columns on `company_roles`:
 * - plans_all: 1 plans everyone, whatever their positions. Roles saved before this stay at 1 (they planned everyone then);
 *   a role with no row is read from code (owner, admin and manager plan everyone, a chef plans only what a row says).
 * - plan_positions: JSON list of position ids; a person may be planned when every one of their positions is on a list.
 * - plan_sites: JSON list of site ids the role plans at; an empty list means every site.
 * A deleted position or site simply matches nothing, so no cleanup is needed.
 */
export const rolePlanReach = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("company_roles")
      .addColumn("plans_all", "integer", (c) => c.notNull().defaultTo(1))
      .execute();
    await db.schema
      .alterTable("company_roles")
      .addColumn("plan_positions", "text", (c) => c.notNull().defaultTo("[]"))
      .execute();
    await db.schema
      .alterTable("company_roles")
      .addColumn("plan_sites", "text", (c) => c.notNull().defaultTo("[]"))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("company_roles").dropColumn("plan_sites").execute();
    await db.schema.alterTable("company_roles").dropColumn("plan_positions").execute();
    await db.schema.alterTable("company_roles").dropColumn("plans_all").execute();
  },
});
