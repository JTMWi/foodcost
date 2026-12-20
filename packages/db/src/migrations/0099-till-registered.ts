import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A till hub says, when it asks for its pairing code, whether it is a registered cash register (till contract 0.10.0): 1 yes, 0 no,
 * null for a screen. Foodcost keeps it on the device when someone types the code. A shared table, so no company column.
 */
export const tillRegistered = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("device_pairings").addColumn("till_registered", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("device_pairings").dropColumn("till_registered").execute();
  },
});
