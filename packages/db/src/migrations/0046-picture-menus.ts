import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * Picture menus (ADR 0029, amendment "picture with data boxes"): a menu may be the owner's own artwork with live boxes on it. `kind` says
 * which a row is (`built`, as every row until now, or `picture`); the picture is a row of `images` with its size in pixels read from the
 * bytes; `layout` is JSON (the boxes as fractions of the picture, the colour of the bars, what a sold-out price shows).
 */
export const pictureMenus = (_kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("menus")
      .addColumn("kind", "text", (c) => c.notNull().defaultTo("built"))
      .execute();
    await db.schema.alterTable("menus").addColumn("image_id", "text").execute();
    await db.schema.alterTable("menus").addColumn("picture_w", "integer").execute();
    await db.schema.alterTable("menus").addColumn("picture_h", "integer").execute();
    await db.schema
      .alterTable("menus")
      .addColumn("layout", "text", (c) => c.notNull().defaultTo("{}"))
      .execute();
  },
  async down(db: Kysely<any>) {
    for (const column of ["layout", "picture_h", "picture_w", "image_id", "kind"])
      await db.schema.alterTable("menus").dropColumn(column).execute();
  },
});
