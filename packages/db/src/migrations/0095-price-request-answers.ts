import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { sql } from "kysely";
import type { DbKind } from "../connect.ts";
import { UNIT_NAMES } from "../units.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Price requests, phase R2 (ADR 0039): what a supplier answered, typed by hand. One row per supplier and request line
 * (`price_request_answers`), and the supplier's own terms on its row of `price_request_suppliers` (delivery cost, minimum order, free
 * delivery from, how long the prices hold, days to pay). Nothing here is a price of ours and nothing reaches the price history: that is a
 * separate, previewed step in phase R4. The pack unit has the same database rule as every unit column.
 */
export const priceRequestAnswers = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("price_request_answers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("request_id", "text", (c) => c.notNull().references("price_requests.id").onDelete("cascade"))
      .addColumn("vendor_id", "text", (c) => c.notNull())
      .addColumn("line_id", "text", (c) => c.notNull().references("price_request_lines.id").onDelete("cascade"))
      .addColumn("available", "integer", (c) => c.notNull())
      .addColumn("pack_name", "text")
      .addColumn("pack_qty", real)
      .addColumn("pack_unit", "text")
      .addColumn("pack_price_cents", "integer")
      .addColumn("lead_time_days", "integer")
      .addColumn("alternative", "text")
      .addColumn("source", "text", (c) => c.notNull())
      .addColumn("updated_by", "text")
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("price_request_answers_cell")
      .on("price_request_answers")
      .columns(["company_id", "request_id", "vendor_id", "line_id"])
      .unique()
      .execute();
    for (const col of ["delivery_cost_cents", "min_order_cents", "free_delivery_cents", "days_to_pay"])
      await db.schema.alterTable("price_request_suppliers").addColumn(col, "integer").execute();
    await db.schema.alterTable("price_request_suppliers").addColumn("valid_until", "text").execute();

    const allowed = sql.raw(UNIT_NAMES.map((u) => `'${u}'`).join(", "));
    if (kind === "postgres") {
      await sql`alter table price_request_answers add constraint price_request_answers_unit_known check (pack_unit is null or pack_unit in (${allowed}))`.execute(
        db,
      );
      await enableCompanyIsolation(db, "price_request_answers");
    } else {
      for (const op of ["insert", "update of pack_unit"])
        await sql`create trigger ${sql.raw(`price_request_answers_unit_known_${op.split(" ")[0]}`)} before ${sql.raw(op)} on price_request_answers
          when new.pack_unit is not null and new.pack_unit not in (${allowed})
          begin select raise(abort, 'price_request_answers.pack_unit is not a unit the app knows'); end`.execute(db);
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("price_request_answers").ifExists().execute();
  },
});
