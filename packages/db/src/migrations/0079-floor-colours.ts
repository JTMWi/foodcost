import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * A colour for a table and for a piece of furniture on the floor plan (ADR 0037, phase 2 of the editor): `#rrggbb` as typed by a colour
 * picker, or null for the look's own colour. Only the plan draws it; nothing else reads it.
 */
export const floorColours = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("floor_tables").addColumn("color", "text").execute();
    await db.schema.alterTable("floor_items").addColumn("color", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("floor_items").dropColumn("color").execute();
    await db.schema.alterTable("floor_tables").dropColumn("color").execute();
  },
});
