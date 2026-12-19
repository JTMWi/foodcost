import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * The order a place is walked in: `stock_levels.shelf_pos`, a counting number per item in one place (0 is first). Null = not placed yet;
 * those items come after the placed ones, by name. It is a layout choice, so it is written with plain statements and not kept in the
 * change history.
 */
export const shelfOrder = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("stock_levels").addColumn("shelf_pos", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("stock_levels").dropColumn("shelf_pos").execute();
  },
});
