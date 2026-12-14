import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Which kitchen station prepares a dish, per site (ADR 0029, amendment "stations"): the same pasta is made at the pasta station in one
 * kitchen and on the line in another, and a station belongs to one site. No row: the dish has no station at that site, and every
 * kitchen display there shows it. The older `menu_items.station_id` could name one station only and is left as it is, unused.
 */
export const dishStations = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("menu_item_stations")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("menu_item_id", "text", (c) => c.notNull().references("menu_items.id").onDelete("cascade"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id").onDelete("cascade"))
      .addColumn("station_id", "text", (c) => c.notNull().references("stations.id").onDelete("cascade"))
      .execute();
    await db.schema.createIndex("menu_item_stations_one").on("menu_item_stations").columns(["menu_item_id", "site_id"]).unique().execute();
    await db.schema.createIndex("menu_item_stations_site").on("menu_item_stations").columns(["company_id", "site_id"]).execute();
    if (kind === "postgres") await enableCompanyIsolation(db, "menu_item_stations");
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("menu_item_stations").ifExists().execute();
  },
});
