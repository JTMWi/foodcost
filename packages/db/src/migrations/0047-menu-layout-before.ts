import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Picture menus, part 3 (ADR 0029, amendment): the layout a picture menu had before its last save that changed it, so one save can be
 * put back. JSON like `layout`; null until a save changed the boxes.
 */
export const menuLayoutBefore = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("menus").addColumn("layout_before", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menus").dropColumn("layout_before").execute();
  },
});
