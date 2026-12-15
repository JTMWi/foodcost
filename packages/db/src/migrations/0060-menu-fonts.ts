import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Fonts a business added to its menus by name (ADR 0029, amendment "added fonts"). `menu_fonts`: one row per family, with the licence
 * text that has to travel with the files and the style sheet that names them. `menu_font_files`: the font files themselves, fetched
 * once and then served by this server, so a screen never asks another site for a font.
 */
export const menuFonts = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const company = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("menu_fonts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("font_id", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("mood", "text", (c) => c.notNull())
      .addColumn("version", "text", (c) => c.notNull())
      .addColumn("licence", "text", (c) => c.notNull())
      .addColumn("faces", "text", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addUniqueConstraint("menu_fonts_one", ["company_id", "font_id"])
      .execute();
    await db.schema
      .createTable("menu_font_files")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", company)
      .addColumn("font_id", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("data", kind === "postgres" ? "bytea" : "blob", (c) => c.notNull())
      .addUniqueConstraint("menu_font_files_one", ["company_id", "font_id", "name"])
      .execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "menu_fonts");
      await enableCompanyIsolation(db, "menu_font_files");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("menu_font_files").ifExists().execute();
    await db.schema.dropTable("menu_fonts").ifExists().execute();
  },
});
