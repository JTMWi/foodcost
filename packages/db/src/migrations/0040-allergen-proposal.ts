import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * A cook who can't confirm an allergen list may say "this contains none, please check" (ADR 0028). It is only a note on an
 * ingredient nobody has checked: `allergens` stays empty (not checked) until someone who may confirm saves the list or turns the
 * note down. The columns say who proposed it and when.
 */
export const allergenProposal = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").addColumn("allergens_proposed_by", "text").execute();
    await db.schema.alterTable("ingredients").addColumn("allergens_proposed_at", "bigint").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("ingredients").dropColumn("allergens_proposed_at").execute();
    await db.schema.alterTable("ingredients").dropColumn("allergens_proposed_by").execute();
  },
});
