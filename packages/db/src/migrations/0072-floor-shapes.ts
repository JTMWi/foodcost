import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Floor plan shapes (ADR 0036, phase 1b): a table can be reshaped by its corners (`points`, a JSON list of `[x, y]` in thousandths of
 * the room; empty = the plain box or ellipse of `x`, `y`, `w`, `h`, which then hold the box around the corners), and a site's plan can
 * hold walls and divisions (`floor_walls`: a line through two or more points with a thickness, never bookable).
 */
export const floorShapes = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("floor_tables").addColumn("points", "text").execute();
    await db.schema
      .createTable("floor_walls")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("points", "text", (c) => c.notNull())
      .addColumn("thickness", "integer", (c) => c.notNull().defaultTo(12))
      .addColumn("sort_order", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("archived_at", "bigint")
      .execute();
    await db.schema.createIndex("floor_walls_site").on("floor_walls").columns(["company_id", "site_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "floor_walls");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("floor_walls").ifExists().execute();
    await db.schema.alterTable("floor_tables").dropColumn("points").execute();
  },
});
