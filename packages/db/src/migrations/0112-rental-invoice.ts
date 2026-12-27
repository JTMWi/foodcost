import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Rental invoice (ADR 0044, phase 4). A booking remembers the invoice of the books made from it (`sale_id`, plain data: the invoice is
 * the books' own and this column only says it was made, once).
 */
export const rentalInvoice = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("rental_bookings").addColumn("sale_id", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("rental_bookings").dropColumn("sale_id").execute();
  },
});
