import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Accounting, phase 2 (ADR 0035): purchases and payables. A bill is a supplier's invoice or credit note that was booked: its
 * entry in the books is locked, and the bill row only adds what a payables list needs (who, number, due date, how much has
 * been paid). A payment is a bank entry of its own, named here. The supplier's VAT number, address and bank account are kept
 * apart from the vendor row, the bank account sealed.
 */
const TABLES = ["ledger_bills", "ledger_bill_payments", "ledger_supplier_details"] as const;

export const bills = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("ledger_bills")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      // Plain data, not a reference: a vendor may be archived or removed and the bill stays.
      .addColumn("vendor_id", "text")
      .addColumn("vendor_name", "text", (c) => c.notNull())
      .addColumn("number", "text", (c) => c.notNull())
      .addColumn("bill_date", "text", (c) => c.notNull())
      .addColumn("due_date", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("net_cents", "bigint", (c) => c.notNull())
      .addColumn("vat_cents", "bigint", (c) => c.notNull())
      .addColumn("total_cents", "bigint", (c) => c.notNull())
      .addColumn("paid_cents", "bigint", (c) => c.notNull().defaultTo(0))
      .addColumn("entry_id", "text", (c) => c.notNull().references("ledger_entries.id"))
      .addColumn("source", "text", (c) => c.notNull())
      .addColumn("source_id", "text")
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_bills_due").on("ledger_bills").columns(["company_id", "due_date"]).execute();
    await db.schema.createIndex("ledger_bills_vendor").on("ledger_bills").columns(["company_id", "vendor_name"]).execute();

    await db.schema
      .createTable("ledger_bill_payments")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("bill_id", "text", (c) => c.notNull().references("ledger_bills.id"))
      .addColumn("entry_id", "text", (c) => c.notNull().references("ledger_entries.id"))
      .addColumn("date", "text", (c) => c.notNull())
      .addColumn("amount_cents", "bigint", (c) => c.notNull())
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_bill_payments_bill").on("ledger_bill_payments").columns(["company_id", "bill_id"]).execute();

    await db.schema
      .createTable("ledger_supplier_details")
      .addColumn("vendor_id", "text", (c) => c.notNull())
      .addColumn("company_id", "text", own)
      .addColumn("vat_number", "text")
      .addColumn("address", "text")
      /** Sealed, with context "ledger_supplier_details.iban:<vendor id>". */
      .addColumn("iban_sealed", "text")
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .addPrimaryKeyConstraint("ledger_supplier_details_pk", ["company_id", "vendor_id"])
      .execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
