import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Price requests, phase R4 (ADR 0039): two marks on a request. `orders_made_at` is when its draft orders were made and `prices_used_at` when
 * its quoted prices were put on the price list, so neither button works twice by accident. Both stay empty until then.
 */
export const priceRequestUse = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("price_requests").addColumn("orders_made_at", "bigint").execute();
    await db.schema.alterTable("price_requests").addColumn("prices_used_at", "bigint").execute();
  },
  async down() {},
});
