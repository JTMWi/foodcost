import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Accounting, phase 3 (ADR 0035): sales and customers. A customer is who the business invoices (a company, a caterer). A sale is
 * an invoice or credit note to one: its entry in the books is locked, and the row adds the invoice number (one gapless run per
 * financial year), the due date and what has been received. Daily takings are plain entries (source "takings") and need no table.
 */
const TABLES = ["ledger_customers", "ledger_sales", "ledger_sale_receipts"] as const;

export const sales = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("ledger_customers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("vat_number", "text")
      .addColumn("address", "text")
      .addColumn("email", "text")
      .addColumn("payment_days", "integer")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_customers_name").on("ledger_customers").columns(["company_id", "name"]).execute();

    await db.schema
      .createTable("ledger_sales")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("customer_id", "text", (c) => c.notNull().references("ledger_customers.id"))
      .addColumn("customer_name", "text", (c) => c.notNull())
      .addColumn("year_id", "text", (c) => c.notNull().references("ledger_years.id"))
      .addColumn("number", "integer", (c) => c.notNull())
      .addColumn("sale_date", "text", (c) => c.notNull())
      .addColumn("due_date", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("net_cents", "bigint", (c) => c.notNull())
      .addColumn("vat_cents", "bigint", (c) => c.notNull())
      .addColumn("total_cents", "bigint", (c) => c.notNull())
      .addColumn("received_cents", "bigint", (c) => c.notNull().defaultTo(0))
      .addColumn("note", "text")
      .addColumn("entry_id", "text", (c) => c.notNull().references("ledger_entries.id"))
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    // The invoice number runs without gaps per year: the unique index holds it, and a lock hands the next one out.
    await db.schema.createIndex("ledger_sales_number").on("ledger_sales").columns(["company_id", "year_id", "number"]).unique().execute();
    await db.schema.createIndex("ledger_sales_due").on("ledger_sales").columns(["company_id", "due_date"]).execute();

    await db.schema
      .createTable("ledger_sale_receipts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("sale_id", "text", (c) => c.notNull().references("ledger_sales.id"))
      .addColumn("entry_id", "text", (c) => c.notNull().references("ledger_entries.id"))
      .addColumn("date", "text", (c) => c.notNull())
      .addColumn("amount_cents", "bigint", (c) => c.notNull())
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_sale_receipts_sale").on("ledger_sale_receipts").columns(["company_id", "sale_id"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
