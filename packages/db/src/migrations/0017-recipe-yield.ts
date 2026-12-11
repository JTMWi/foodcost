import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * How much a whole recipe makes, by weight, volume or pieces ("2.5 l"), so another recipe can use part
 * of it by amount ("200 ml of stock") and not only by servings. Both columns empty: not said, as before.
 * A line that uses a recipe keeps `unit` "serving" for servings, or carries the unit of the amount.
 */
export const recipeYield = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("recipes").addColumn("yield_qty", "real").execute();
    await db.schema.alterTable("recipes").addColumn("yield_unit", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("recipes").dropColumn("yield_unit").execute();
    await db.schema.alterTable("recipes").dropColumn("yield_qty").execute();
  },
});
