import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * How the mail of an invitation went (Team screen). One row per invitation, named by the invitation's own id (the sign-in library's
 * table has no room for it): the language it was written in, whether it went out or failed, and why in a sentence. No row = no mail was
 * tried (no mail host then, or an invitation made before this existed).
 */
export const invitationMail = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("invitation_mail")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("language", "text", (c) => c.notNull().defaultTo("en"))
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("reason", "text")
      .addColumn("at", "bigint", (c) => c.notNull())
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "invitation_mail");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("invitation_mail").ifExists().execute();
  },
});
