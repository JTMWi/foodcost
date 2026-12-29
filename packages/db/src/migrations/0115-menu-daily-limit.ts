import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A dish may say how many of it can be sold in one business day (`menu_items.daily_limit`). Null keeps what a dish always did: no limit.
 * Nothing else is stored: whether the limit is reached is worked out from the day's sales when it is asked.
 */
export const menuDailyLimit = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").addColumn("daily_limit", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").dropColumn("daily_limit").execute();
  },
});
