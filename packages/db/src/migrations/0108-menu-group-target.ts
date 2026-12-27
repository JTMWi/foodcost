import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A food cost target for a whole menu group (a bar's spirits are not held to the percentage of its starters). Null = the group has none,
 * so a dish falls back to the company's target as before. A dish's own target still comes first. The same column type as
 * `menu_items.target_food_cost_percent`, so a percentage with a decimal fits on both databases.
 */
export const menuGroupTarget = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("menu_groups")
      .addColumn("target_food_cost_percent", kind === "postgres" ? "double precision" : "real")
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menu_groups").dropColumn("target_food_cost_percent").execute();
  },
});
