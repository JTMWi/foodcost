import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * How a dish is served, for the people who plate it: words (`serving_instructions`) and pictures (`serving_photos`, a JSON
 * list of image ids, as a recipe's `photos`). Both optional; a dish that was there has neither. Never shown to guests:
 * the description for guests is `customer_description`.
 */
export const servingInstructions = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").addColumn("serving_instructions", "text").execute();
    await db.schema.alterTable("menu_items").addColumn("serving_photos", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").dropColumn("serving_photos").execute();
    await db.schema.alterTable("menu_items").dropColumn("serving_instructions").execute();
  },
});
