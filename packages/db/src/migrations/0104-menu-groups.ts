import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";

/**
 * What a till called a department is a menu group in Foodcost (the word "department" stays with the tasks add-on): the table `departments` is
 * now `menu_groups` and `menu_items.department_id` is `menu_group_id`. Nothing else changes: ids, codes and rows stay as they were, and so do the
 * foreign key and the row-level security rule (both follow the table). The change history is append-only, so an older line keeps the old
 * names; `undoChange` reads them as the new ones (`LEGACY_NAMES` in `history.ts`).
 */
export const menuGroups = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("departments").renameTo("menu_groups").execute();
    if (kind === "postgres") await sql`alter index departments_code rename to menu_groups_code`.execute(db);
    else {
      // SQLite has no ALTER INDEX: make the index again under its new name.
      await sql`drop index if exists departments_code`.execute(db);
      await db.schema.createIndex("menu_groups_code").on("menu_groups").columns(["company_id", "code"]).unique().execute();
    }
    await db.schema.alterTable("menu_items").renameColumn("department_id", "menu_group_id").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("menu_items").renameColumn("menu_group_id", "department_id").execute();
    await db.schema.alterTable("menu_groups").renameTo("departments").execute();
    if (kind === "postgres") await sql`alter index menu_groups_code rename to departments_code`.execute(db);
    else {
      await sql`drop index if exists menu_groups_code`.execute(db);
      await db.schema.createIndex("departments_code").on("departments").columns(["company_id", "code"]).unique().execute();
    }
  },
});
