import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * The payment terms of a quote (ADR 0038): the deposit can be a fixed amount instead of a percentage (`deposit_cents`, whole cents; only one
 * of the two is set), and each invoice has a pay-before day (`deposit_due`, `rest_due`, ISO dates; null = none). Plain data, all optional.
 */
export const quoteTerms: Migration = {
  async up(db: Kysely<any>) {
    await db.schema.alterTable("quotes").addColumn("deposit_cents", "integer").execute();
    await db.schema.alterTable("quotes").addColumn("deposit_due", "text").execute();
    await db.schema.alterTable("quotes").addColumn("rest_due", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("quotes").dropColumn("rest_due").execute();
    await db.schema.alterTable("quotes").dropColumn("deposit_due").execute();
    await db.schema.alterTable("quotes").dropColumn("deposit_cents").execute();
  },
};
