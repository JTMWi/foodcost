import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Mail waiting to go out (ADR 0025). A mail is queued inside the transaction of what it is about (a publish, an
 * answer to time off) and sent by a timer outside any transaction, so a slow mail server holds nothing.
 * `key` makes queuing the same mail twice a no-op.
 */
export const mailOutbox = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("mail_outbox")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("staff_id", "text", (c) => c.references("staff.id").onDelete("set null"))
      .addColumn("to_email", "text", (c) => c.notNull())
      .addColumn("subject", "text", (c) => c.notNull())
      .addColumn("body", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("key", "text", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("next_try_at", "bigint", (c) => c.notNull())
      .addColumn("last_error", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("sent_at", "bigint")
      .addUniqueConstraint("mail_outbox_one", ["company_id", "key"])
      .execute();
    await db.schema.createIndex("mail_outbox_due").on("mail_outbox").columns(["status", "next_try_at"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "mail_outbox");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("mail_outbox").ifExists().execute();
  },
});
