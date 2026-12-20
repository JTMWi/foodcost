import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * What the person who books a kitchen order may say about it: `kind` ("dine_in" or "takeout"; null = not said) and `guests` (how many
 * people it is for; null = not said). Both are shown on the kitchen display's card; neither changes what is made or any stock.
 */
export const orderKind = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("kitchen_orders").addColumn("kind", "text").execute();
    await db.schema.alterTable("kitchen_orders").addColumn("guests", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("kitchen_orders").dropColumn("guests").execute();
    await db.schema.alterTable("kitchen_orders").dropColumn("kind").execute();
  },
});
