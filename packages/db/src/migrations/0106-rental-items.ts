import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Rental items (ADR 0044, phase 1): what a business lends out. `rental_assets` is one row per single item (a van) or per group
 * of identical items (50 chairs, `kind` `quantity` with `quantity` of them), `rental_rates` is its rate card (a price per hour,
 * day, weekend or week, and the shortest period), and `rental_blocks` takes some or all of an item out of use for a period
 * (service, a hold). The blocks are the only thing that claims an item until bookings arrive in phase 2; the availability check
 * reads claims from one place, so a booking becomes one more kind of claim. Money is whole cents, times are epoch milliseconds.
 * The rate's period is called `per`, not `unit`: it is not a measuring unit and the unit rules of migration 0052 do not apply.
 */
const TABLES = ["rental_assets", "rental_rates", "rental_blocks"] as const;

export const rentalItems = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("rental_assets")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("category", "text")
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("quantity", "integer", (c) => c.notNull())
      .addColumn("serial_number", "text")
      .addColumn("purchase_value_cents", "integer")
      .addColumn("replacement_value_cents", "integer")
      .addColumn("buffer_minutes", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("note", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("rental_assets_site").on("rental_assets").columns(["company_id", "site_id"]).execute();

    await db.schema
      .createTable("rental_rates")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("asset_id", "text", (c) => c.notNull().references("rental_assets.id").onDelete("cascade"))
      .addColumn("per", "text", (c) => c.notNull())
      .addColumn("price_cents", "integer", (c) => c.notNull())
      .addColumn("min_periods", "integer", (c) => c.notNull().defaultTo(1))
      .execute();
    await db.schema.createIndex("rental_rates_asset").on("rental_rates").columns(["company_id", "asset_id", "per"]).unique().execute();

    await db.schema
      .createTable("rental_blocks")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("asset_id", "text", (c) => c.notNull().references("rental_assets.id").onDelete("cascade"))
      .addColumn("from_at", "bigint", (c) => c.notNull())
      .addColumn("to_at", "bigint", (c) => c.notNull())
      .addColumn("qty", "integer", (c) => c.notNull())
      .addColumn("reason", "text")
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("rental_blocks_asset").on("rental_blocks").columns(["company_id", "asset_id", "from_at"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
