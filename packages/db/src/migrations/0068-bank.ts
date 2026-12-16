import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Accounting, phase 4 (ADR 0035): bank and cash. A bank line is one row of a statement file (CODA, CAMT.053 or CSV) read by us:
 * what the bank says happened. It waits as `open` until someone books it (against a bill, an invoice or an account), or sets it
 * aside as `ignored`. The fingerprint stops the same line coming in twice from an overlapping file. A cash count is what was
 * counted in the till drawer or the safe on a day, beside what the books expected; its difference is booked as an entry.
 */
const TABLES = ["ledger_bank_lines", "ledger_cash_counts"] as const;

export const bank = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("ledger_bank_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("fingerprint", "text", (c) => c.notNull())
      .addColumn("iban", "text")
      .addColumn("line_date", "text", (c) => c.notNull())
      .addColumn("amount_cents", "bigint", (c) => c.notNull())
      .addColumn("counterparty", "text")
      .addColumn("counterparty_iban", "text")
      .addColumn("message", "text")
      .addColumn("status", "text", (c) => c.notNull().defaultTo("open"))
      .addColumn("entry_id", "text", (c) => c.references("ledger_entries.id"))
      .addColumn("booked_as", "text")
      .addColumn("file_name", "text")
      .addColumn("imported_by", "text", (c) => c.notNull())
      .addColumn("imported_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_bank_lines_fp").on("ledger_bank_lines").columns(["company_id", "fingerprint"]).unique().execute();
    await db.schema.createIndex("ledger_bank_lines_date").on("ledger_bank_lines").columns(["company_id", "status", "line_date"]).execute();

    await db.schema
      .createTable("ledger_cash_counts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("count_date", "text", (c) => c.notNull())
      .addColumn("counted_cents", "bigint", (c) => c.notNull())
      .addColumn("expected_cents", "bigint", (c) => c.notNull())
      .addColumn("difference_cents", "bigint", (c) => c.notNull())
      .addColumn("entry_id", "text", (c) => c.references("ledger_entries.id"))
      .addColumn("note", "text")
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("ledger_cash_counts_date").on("ledger_cash_counts").columns(["company_id", "count_date"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
