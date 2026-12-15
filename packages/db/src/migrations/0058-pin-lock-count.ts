import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * A PIN lock that grows (security audit of 14 December, finding 7). `staff_pins.lock_count` is how many times in a row the person was
 * locked since a right PIN: the first lock lasts ten minutes, the second an hour, every later one a day. A right PIN or a new PIN
 * puts it back to 0.
 */
export const pinLockCount: Migration = {
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("staff_pins")
      .addColumn("lock_count", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("staff_pins").dropColumn("lock_count").execute();
  },
};
