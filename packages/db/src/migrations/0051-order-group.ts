import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * One order to a supplier for several sites: each site keeps its own order (its lines, its delivery), and the orders that go out together
 * share a `group_id`. Null: an order on its own, as every order was before.
 */
export const orderGroup = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("purchase_orders").addColumn("group_id", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("purchase_orders").dropColumn("group_id").execute();
  },
});
