import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Which person an invitation is for (ADR 0043). One row per invitation, named by the invitation's own id (the sign-in library's table has
 * no room for it): the person record that the invitation made or picked, so the login that accepts it is joined to exactly that person.
 * No row = an invitation made before this existed, or one for someone with no person yet; those are joined by email address as before.
 */
export const invitationPeople = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("invitation_people")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.notNull().references("staff.id").onDelete("cascade"))
      .addColumn("invited_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("invitation_people_staff").on("invitation_people").column("staff_id").execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "invitation_people");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("invitation_people").ifExists().execute();
  },
});
