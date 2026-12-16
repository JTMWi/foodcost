import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * A colour per position, for reading the roster: `positions.color` is a number from the fixed set (1 to 10), or null
 * while nobody chose one, in which case the position is shown in the colour its place in the list gives it.
 */
export const positionColour = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("positions").addColumn("color", "integer").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("positions").dropColumn("color").execute();
  },
});
