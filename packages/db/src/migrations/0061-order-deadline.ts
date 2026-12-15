import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A supplier's order deadline as numbers, so the app can work out the next one and remind people: how many days before the
 * delivery day the order must be in (0 = the day itself) and until what time, in minutes from midnight. Both optional; the
 * older free text (`order_deadline`) stays for suppliers that only have words.
 */
export const orderDeadline = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("vendors").addColumn("order_days_before", "integer").execute();
    await db.schema.alterTable("vendors").addColumn("order_by_minute", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("vendors").dropColumn("order_by_minute").execute();
    await db.schema.alterTable("vendors").dropColumn("order_days_before").execute();
  },
});
