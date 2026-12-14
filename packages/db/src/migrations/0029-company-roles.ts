import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Roles a business can edit (ADR 0027). A person's roles stay in the sign-in library's memberships (one text, commas
 * between roles); this table holds what a role allows. No row for a role name means the ready-made role in code, so an
 * update changes nobody's access.
 * - key: what memberships hold ("chef", or "r_..." for a role a business made); one per business.
 * - switches: JSON list of "area.action" the role has on.
 * - preset and preset_snapshot: the ready-made role it started from and what that set at that moment (a copy, not a link).
 * - task_level: staff, cook, chef, manager or owner (ADR 0022); a person's level is the highest of their roles.
 */
export const companyRoles = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("company_roles")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("key", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("switches", "text", (c) => c.notNull())
      .addColumn("preset", "text")
      .addColumn("preset_snapshot", "text")
      .addColumn("task_level", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("archived_at", "bigint")
      .addUniqueConstraint("company_roles_key", ["company_id", "key"])
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "company_roles");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("company_roles").ifExists().execute();
  },
});
