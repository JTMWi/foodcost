import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Pictures (recipe photos and step photos, ported from the old app). The
 * bytes live in the database so a backup holds everything. A recipe lists
 * its photos in `recipes.photos` (JSON array of image ids, the first is the
 * main photo); steps keep their `imageId`. Pictures no recipe uses, and no
 * recorded change could bring back, are removed after a grace period.
 */
export const images = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("images")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("mime", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("data", kind === "postgres" ? "bytea" : "blob", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("images_company_created").on("images").columns(["company_id", "created_at"]).execute();
    await db.schema.alterTable("recipes").addColumn("photos", "text").execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "images");
  },

  async down(db: Kysely<any>) {
    await db.schema.alterTable("recipes").dropColumn("photos").execute();
    await db.schema.dropTable("images").ifExists().execute();
  },
});
