import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Shares of a production plan for other sites (ADR 0031, phase 6, the central kitchen): "of the 40 servings made here, 12 go to Site B".
 * A share moves no stock until it is sent; sending is one transfer event pair, kept once by `sent_at`.
 */
export const planShares = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("production_plan_shares")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("plan_id", "text", (c) => c.notNull().references("production_plans.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("servings", real, (c) => c.notNull())
      .addColumn("sent_at", "bigint")
      .addColumn("sent_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("production_plan_shares_plan_site")
      .on("production_plan_shares")
      .columns(["company_id", "plan_id", "site_id"])
      .unique()
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "production_plan_shares");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("production_plan_shares").ifExists().execute();
  },
});
