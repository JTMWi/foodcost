import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * The usual yield of an ingredient, in percent (peeled carrots give 80 %): `ingredients.yield_percent`. Optional. A recipe line that
 * has no yield of its own takes this one; a line's own yield wins. Empty: not said, so nothing changes for what existed before.
 */
export const ingredientYield = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").addColumn("yield_percent", "real").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").dropColumn("yield_percent").execute();
  },
});
