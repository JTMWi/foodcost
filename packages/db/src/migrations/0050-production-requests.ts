import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * A site asks another site to make a batch for it (ADR 0031, the central kitchen): "Branch asks Main for 12 servings of dough for
 * Friday". An ask moves no stock and is no demand; saying yes puts it into a production plan as a share (`plan_id`), saying no closes it.
 */
export const productionRequests = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("production_requests")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("recipe_id", "text", (c) => c.notNull().references("recipes.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("from_site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("day", "text", (c) => c.notNull())
      .addColumn("servings", real, (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("plan_id", "text")
      .addColumn("answer_note", "text")
      .addColumn("asked_by", "text")
      .addColumn("asked_at", "bigint", (c) => c.notNull())
      .addColumn("answered_by", "text")
      .addColumn("answered_at", "bigint")
      .execute();
    await db.schema.createIndex("production_requests_status").on("production_requests").columns(["company_id", "status", "day"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "production_requests");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("production_requests").ifExists().execute();
  },
});
