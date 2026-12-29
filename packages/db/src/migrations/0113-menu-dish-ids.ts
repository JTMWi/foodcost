import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A built menu may name its dishes and their order (`dish_ids`, JSON list of `menu_items` ids). Null keeps what a menu always did:
 * every live dish of its categories, by name. Plain data, so a dish that is archived, hidden or gone is skipped when the menu is shown.
 */
export const menuDishIds = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("menus").addColumn("dish_ids", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menus").dropColumn("dish_ids").execute();
  },
});
