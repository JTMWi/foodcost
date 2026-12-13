import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Who checked an ingredient's allergens, when, and where the list came from (ADR 0028). All three stay empty for an
 * ingredient that was checked before this column existed: it keeps its list, and shows "checked, by whom is not recorded".
 */
export const allergenCheck = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").addColumn("allergens_by", "text").execute();
    await db.schema.alterTable("ingredients").addColumn("allergens_at", "bigint").execute();
    await db.schema.alterTable("ingredients").addColumn("allergens_source", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").dropColumn("allergens_source").execute();
    await db.schema.alterTable("ingredients").dropColumn("allergens_at").execute();
    await db.schema.alterTable("ingredients").dropColumn("allergens_by").execute();
  },
});
