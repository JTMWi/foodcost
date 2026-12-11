import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Invoice and delivery-note import (ported from the old app's invoice.js).
 * `invoices` keeps each read file with what was read from it; once applied it
 * also keeps the outcome (prices before and after, the effect on recipes and
 * dishes), which the supplier comparison reads. Files that were read but never
 * applied are removed after a day. `invoice_matches` remembers which
 * ingredient a supplier's wording meant, for that supplier's next invoice.
 */
export const invoices = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("invoices")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("vendor_id", "text", (c) => c.references("vendors.id").onDelete("set null"))
      .addColumn("vendor_name", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("filename", "text", (c) => c.notNull())
      .addColumn("mime", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("reader", "text", (c) => c.notNull())
      .addColumn("data", kind === "postgres" ? "bytea" : "blob", (c) => c.notNull())
      .addColumn("invoice_number", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("invoice_date", "text", (c) => c.notNull().defaultTo(""))
      .addColumn("lines", "text", (c) => c.notNull())
      .addColumn("applied_at", "bigint")
      .addColumn("applied_by", "text")
      .addColumn("batch_id", "text")
      .addColumn("result", "text")
      .execute();
    await db.schema.createIndex("invoices_company_created").on("invoices").columns(["company_id", "created_at"]).execute();
    await db.schema
      .createTable("invoice_matches")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("vendor_key", "text", (c) => c.notNull())
      .addColumn("description_key", "text", (c) => c.notNull())
      .addColumn("ingredient_id", "text", (c) => c.notNull().references("ingredients.id").onDelete("cascade"))
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("invoice_matches_key")
      .on("invoice_matches")
      .columns(["company_id", "vendor_key", "description_key"])
      .unique()
      .execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "invoices");
      await enableCompanyIsolation(db, "invoice_matches");
    }
  },

  async down(db: Kysely<any>) {
    await db.schema.dropTable("invoice_matches").ifExists().execute();
    await db.schema.dropTable("invoices").ifExists().execute();
  },
});
