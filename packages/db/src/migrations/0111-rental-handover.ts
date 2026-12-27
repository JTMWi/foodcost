import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Rental deposit, hand-over and return (ADR 0044, phase 3). A booking gets a deposit (an amount, when it was taken, what was kept and
 * why; recorded only, nothing is charged) and the moments it went out, came back and was closed. `rental_checklists` is the list of
 * things to check per item category (a row with no category is the list for the rest), `rental_inspections` is one filled-in list per
 * booking line and phase (`out` or `back`) with the name the customer typed as their signature, `rental_damage` is a note on damaged
 * items (words, cost, whether a block holds the item back until it is fixed) and `rental_files` holds the photos, type read from the
 * bytes. Money is whole cents, times are epoch milliseconds.
 */
const TABLES = ["rental_checklists", "rental_inspections", "rental_damage", "rental_files"] as const;

export const rentalHandover = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    await db.schema
      .alterTable("rental_bookings")
      .addColumn("deposit_cents", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.alterTable("rental_bookings").addColumn("deposit_taken_at", "bigint").execute();
    await db.schema.alterTable("rental_bookings").addColumn("deposit_settled_at", "bigint").execute();
    await db.schema
      .alterTable("rental_bookings")
      .addColumn("deposit_kept_cents", "integer", (c) => c.notNull().defaultTo(0))
      .execute();
    await db.schema.alterTable("rental_bookings").addColumn("deposit_note", "text").execute();
    await db.schema.alterTable("rental_bookings").addColumn("out_at", "bigint").execute();
    await db.schema.alterTable("rental_bookings").addColumn("returned_at", "bigint").execute();
    await db.schema.alterTable("rental_bookings").addColumn("closed_at", "bigint").execute();

    await db.schema
      .createTable("rental_checklists")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("category", "text")
      .addColumn("items", "text", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("rental_checklists_category")
      .on("rental_checklists")
      .columns(["company_id", "category"])
      .unique()
      .execute();

    await db.schema
      .createTable("rental_inspections")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("booking_id", "text", (c) => c.notNull().references("rental_bookings.id").onDelete("cascade"))
      .addColumn("line_id", "text", (c) => c.notNull().references("rental_booking_lines.id").onDelete("cascade"))
      .addColumn("phase", "text", (c) => c.notNull())
      .addColumn("answers", "text", (c) => c.notNull())
      .addColumn("note", "text")
      .addColumn("signed_name", "text")
      .addColumn("done_by", "text")
      .addColumn("done_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("rental_inspections_line")
      .on("rental_inspections")
      .columns(["company_id", "line_id", "phase"])
      .unique()
      .execute();

    await db.schema
      .createTable("rental_damage")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("asset_id", "text", (c) => c.notNull().references("rental_assets.id"))
      .addColumn("booking_id", "text", (c) => c.references("rental_bookings.id").onDelete("set null"))
      .addColumn("qty", "integer", (c) => c.notNull())
      .addColumn("description", "text", (c) => c.notNull())
      .addColumn("cost_cents", "integer")
      .addColumn("block_id", "text")
      .addColumn("found_at", "bigint", (c) => c.notNull())
      .addColumn("fixed_at", "bigint")
      .addColumn("created_by", "text")
      .execute();
    await db.schema.createIndex("rental_damage_asset").on("rental_damage").columns(["company_id", "asset_id", "found_at"]).execute();

    await db.schema
      .createTable("rental_files")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("booking_id", "text", (c) => c.notNull().references("rental_bookings.id").onDelete("cascade"))
      .addColumn("damage_id", "text", (c) => c.references("rental_damage.id").onDelete("cascade"))
      .addColumn("phase", "text")
      .addColumn("mime", "text", (c) => c.notNull())
      .addColumn("size", "integer", (c) => c.notNull())
      .addColumn("data", kind === "postgres" ? "bytea" : "blob", (c) => c.notNull())
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("rental_files_booking").on("rental_files").columns(["company_id", "booking_id"]).execute();

    if (kind === "postgres") for (const t of TABLES) await enableCompanyIsolation(db, t);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
