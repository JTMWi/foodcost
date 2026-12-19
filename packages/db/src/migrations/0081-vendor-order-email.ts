import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Where a supplier takes its orders: `vendors.order_email`, the address of the rep or the order desk. Optional. An order is only ever
 * mailed to this address (never to one typed with the order), so mailing an order cannot be used to write to anyone else.
 */
export const vendorOrderEmail = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("vendors").addColumn("order_email", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("vendors").dropColumn("order_email").execute();
  },
});
