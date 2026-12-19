import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * Where the chairs of a table stand (ADR 0037, phase 3 of the editor): `floor_tables.chairs` is a JSON list of `[x, y]`, one per seat, as
 * fractions of the table's own box (0 to 1 is across the table, less or more is beside it), so the chairs follow the table when it is
 * moved or resized. Null = the plan spreads the chairs round the table by itself. The number of seats stays `seats`.
 */
export const floorChairs = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("floor_tables").addColumn("chairs", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("floor_tables").dropColumn("chairs").execute();
  },
});
