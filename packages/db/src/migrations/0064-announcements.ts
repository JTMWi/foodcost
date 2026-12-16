import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Announcements: something a planner tells all staff, one way (nobody answers). A row is the words, who wrote them
 * and when, and the last day it is shown (`until`, an ISO date; null = until it is taken away). Taking one away sets
 * `removed_at`; the words are never changed afterwards.
 */
export const announcements = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("announcements")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("text", "text", (c) => c.notNull())
      .addColumn("until", "text")
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_by_name", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("removed_at", "bigint")
      .execute();
    await db.schema.createIndex("announcements_newest").on("announcements").columns(["company_id", "created_at"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "announcements");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("announcements").ifExists().execute();
  },
});
