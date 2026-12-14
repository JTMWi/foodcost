import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Supplier statistics, phase 4:
 * - invoices.charges: the transport, deposit and other charge lines of an invoice (JSON), which the reader used to drop with a
 *   warning. They are no prices, but they are money paid to the supplier. Null on an invoice read before this.
 * - supplier_papers: a kept copy of a paper from a supplier that is no invoice to import: a delivery note, a contract, a price
 *   list, a credit note. The bytes are kept as they came; the type is read from them.
 */
export const supplierPapers = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("invoices").addColumn("charges", "text").execute();
    await db.schema
      .createTable("supplier_papers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("vendor_id", "text", (c) => c.notNull().references("vendors.id").onDelete("cascade"))
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("filename", "text", (c) => c.notNull())
      .addColumn("mime", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("data", kind === "postgres" ? "bytea" : "blob", (c) => c.notNull())
      .addColumn("paper_date", "text")
      .addColumn("note", "text")
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("supplier_papers_vendor")
      .on("supplier_papers")
      .columns(["company_id", "vendor_id", "created_at"])
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "supplier_papers");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("supplier_papers").execute();
    await db.schema.alterTable("invoices").dropColumn("charges").execute();
  },
});
