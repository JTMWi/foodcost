import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Accounting, phase 5 (ADR 0035): the VAT return. The return itself is worked out from the books every time it is asked for; this
 * table keeps only what was filed: the period, the grids as they were then, the amount due (negative = to recover), the day it was filed
 * in Intervat by hand (A8) and the settlement entry that moved the VAT accounts. One filing per period.
 */
export const vatReturns = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("ledger_vat_returns")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("period_from", "text", (c) => c.notNull())
      .addColumn("period_to", "text", (c) => c.notNull())
      .addColumn("grids", "text", (c) => c.notNull())
      .addColumn("due_cents", "bigint", (c) => c.notNull())
      .addColumn("entry_id", "text", (c) => c.references("ledger_entries.id"))
      .addColumn("filed_on", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("created_by", "text", (c) => c.notNull())
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("ledger_vat_returns_period")
      .on("ledger_vat_returns")
      .columns(["company_id", "period_from", "period_to"])
      .unique()
      .execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "ledger_vat_returns");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("ledger_vat_returns").ifExists().execute();
  },
});
