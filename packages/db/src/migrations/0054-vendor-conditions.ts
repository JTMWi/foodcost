import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A supplier's delivery conditions (supplier statistics, phase 3): minimum order, delivery cost, the amount from which delivery is free,
 * delivery days, order deadline and days to pay. Every one is optional: empty means "not said", and nothing is assumed.
 * An ingredient may say how many days it keeps, which is only used to suggest what to add to an order.
 */
const VENDOR: [string, "integer" | "text"][] = [
  ["min_order_cents", "integer"],
  ["delivery_cost_cents", "integer"],
  ["free_delivery_cents", "integer"],
  ["delivery_days", "text"],
  ["order_deadline", "text"],
  ["payment_days", "integer"],
];
export const vendorConditions = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    for (const [name, type] of VENDOR) await db.schema.alterTable("vendors").addColumn(name, type).execute();
    await db.schema.alterTable("ingredients").addColumn("shelf_life_days", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").dropColumn("shelf_life_days").execute();
    for (const [name] of [...VENDOR].reverse()) await db.schema.alterTable("vendors").dropColumn(name).execute();
  },
});
