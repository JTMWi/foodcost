import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * The deposit invoice of a quote (ADR 0038, phase Q4): the id of the invoice (`ledger_sales`) made for the deposit. Plain data like
 * `sale_id`, which stays the id of the invoice for the rest (or for the whole price when there was no deposit): no foreign key into an
 * optional part.
 */
export const quoteInvoices: Migration = {
  async up(db: Kysely<any>) {
    await db.schema.alterTable("quotes").addColumn("deposit_sale_id", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("quotes").dropColumn("deposit_sale_id").execute();
  },
};
