import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Parked orders (ADR 0029, amendment "parked orders"): an order for the kitchen may be booked ahead with the moment it is wanted
 * (`ready_at`). Until a little before that moment it is parked: kitchen displays list it as upcoming and do not treat it as new.
 * `released_at` is a tap by a server or a cook that lets it go early (`released_by` is the login, or the screen's id for a display).
 * Nothing is written when the time comes: whether an order is parked is worked out from these columns and the clock.
 */
export const parkedOrders = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("kitchen_orders").addColumn("ready_at", "bigint").execute();
    await db.schema.alterTable("kitchen_orders").addColumn("released_at", "bigint").execute();
    await db.schema.alterTable("kitchen_orders").addColumn("released_by", "text").execute();
  },
  async down(db: Kysely<any>) {
    for (const c of ["released_by", "released_at", "ready_at"]) await db.schema.alterTable("kitchen_orders").dropColumn(c).execute();
  },
});
