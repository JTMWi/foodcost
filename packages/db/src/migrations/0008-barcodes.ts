import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Barcodes on ingredients (ported from the old app's inventory): a product's
 * own code, or an in-store code the app makes (EAN-13 starting with 2, the
 * range kept for in-store use). One code belongs to one ingredient per company.
 */
export const barcodes = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("barcodes")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("code", "text", (c) => c.notNull())
      .addColumn("ingredient_id", "text", (c) => c.notNull().references("ingredients.id").onDelete("cascade"))
      .addColumn("label", "text")
      .addColumn("internal", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("barcodes_code").on("barcodes").columns(["company_id", "code"]).unique().execute();
    await db.schema.createIndex("barcodes_ingredient").on("barcodes").columns(["company_id", "ingredient_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "barcodes");
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("barcodes").ifExists().execute();
  },
});
