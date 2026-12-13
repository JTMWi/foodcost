import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/** Days a supplier needs between an order and the delivery (ADR 0031, phase 4). Optional: nothing is assumed when it is empty. */
export const vendorLeadTime = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("vendors").addColumn("lead_time_days", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("vendors").dropColumn("lead_time_days").execute();
  },
});
