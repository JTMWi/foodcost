import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Menu pictures (ADR 0029, phase 5). `display_slides`: a picture (in `images`) shown on a paired screen: how long, whole or filled, and the days it
 * shows from and until. Removing a screen or a picture removes its slides.
 */
export const displaySlides = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("display_slides")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("device_id", "text", (c) => c.notNull().references("devices.id").onDelete("cascade"))
      .addColumn("image_id", "text", (c) => c.notNull().references("images.id").onDelete("cascade"))
      .addColumn("seconds", "integer", (c) => c.notNull().defaultTo(10))
      .addColumn("fit", "text", (c) => c.notNull().defaultTo("whole"))
      .addColumn("show_from", "text")
      .addColumn("show_until", "text")
      .addColumn("sort", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("display_slides_device").on("display_slides").columns(["company_id", "device_id", "sort"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "display_slides");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("display_slides").ifExists().execute();
  },
});
