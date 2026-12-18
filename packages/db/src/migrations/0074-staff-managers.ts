import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Managers of people (ADR 0036). One row says that `manager_id` is a manager of `staff_id` and for which decisions: `main` = 1 marks the
 * person's main manager (one per person, kept by the code, who holds every authority), any other row is an extra manager who holds only
 * the authorities in `authorities` (a JSON list of names). A person with no row reports to nobody.
 */
export const staffManagers = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("staff_managers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("manager_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("main", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("authorities", "text", (c) => c.notNull().defaultTo("[]"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("staff_managers_pair").on("staff_managers").columns(["staff_id", "manager_id"]).unique().execute();
    await db.schema.createIndex("staff_managers_manager").on("staff_managers").columns(["company_id", "manager_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "staff_managers");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("staff_managers").ifExists().execute();
  },
});
