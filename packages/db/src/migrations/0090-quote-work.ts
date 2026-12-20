import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * What an accepted quote was turned into (ADR 0038, phase Q3): the ids of the draft work made by one press of a button, as plain data
 * (`{ orderId, supplierOrderIds }`; the plans are in `plan_ids`). Plain ids, no foreign keys: the work can be changed or removed on its own.
 */
export const quoteWork: Migration = {
  async up(db: Kysely<any>) {
    await db.schema.alterTable("quotes").addColumn("work", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("quotes").dropColumn("work").execute();
  },
};
