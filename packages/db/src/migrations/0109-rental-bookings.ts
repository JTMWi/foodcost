import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Rental bookings (ADR 0044, phase 2). `rental_customers` holds who rents: the name, the kind and a business's VAT number are
 * plain, the contact details and the note are sealed (context `rental_customers.<column>:<id>`). `rental_bookings` is one rental
 * (a number `RB<year>-<n>`, a place, a period, a status, the total in cents) and `rental_booking_lines` are the items on it with
 * how many and the price of the line. A booking that holds its items (request, confirmed, out) is one more kind of claim in the
 * availability check. Money is whole cents, times are epoch milliseconds.
 */
const TABLES = ["rental_customers", "rental_bookings", "rental_booking_lines"] as const;

export const rentalBookings = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .createTable("rental_customers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("vat_number", "text")
      .addColumn("email", "text")
      .addColumn("phone", "text")
      .addColumn("address", "text")
      .addColumn("note", "text")
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("rental_customers_name").on("rental_customers").columns(["company_id", "name"]).execute();

    await db.schema
      .createTable("rental_bookings")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("year", "integer", (c) => c.notNull())
      .addColumn("number", "integer", (c) => c.notNull())
      .addColumn("customer_id", "text", (c) => c.notNull().references("rental_customers.id"))
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("from_at", "bigint", (c) => c.notNull())
      .addColumn("to_at", "bigint", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("delivery", "text", (c) => c.notNull().defaultTo("pickup"))
      .addColumn("delivery_fee_cents", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("total_cents", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("note", "text")
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("rental_bookings_number")
      .on("rental_bookings")
      .columns(["company_id", "year", "number"])
      .unique()
      .execute();
    await db.schema.createIndex("rental_bookings_period").on("rental_bookings").columns(["company_id", "site_id", "from_at"]).execute();
    await db.schema.createIndex("rental_bookings_customer").on("rental_bookings").columns(["company_id", "customer_id"]).execute();

    await db.schema
      .createTable("rental_booking_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("booking_id", "text", (c) => c.notNull().references("rental_bookings.id").onDelete("cascade"))
      .addColumn("asset_id", "text", (c) => c.notNull().references("rental_assets.id"))
      .addColumn("qty", "integer", (c) => c.notNull())
      .addColumn("price_cents", "integer", (c) => c.notNull())
      .addColumn("typed", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.createIndex("rental_booking_lines_booking").on("rental_booking_lines").columns(["company_id", "booking_id"]).execute();
    await db.schema.createIndex("rental_booking_lines_asset").on("rental_booking_lines").columns(["company_id", "asset_id"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
