import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { sql } from "kysely";
import type { DbKind } from "../connect.ts";
import { UNIT_NAMES } from "../units.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Price requests to suppliers (ADR 0039, phase R1): one list of ingredients and quantities (`price_requests` with its
 * `price_request_lines`) that goes to several suppliers (`price_request_suppliers`, one row per supplier with how far it got).
 * Ingredient and supplier ids are plain data (a supplier or ingredient may be archived or deleted later; the lines keep the
 * words as written and the supplier row keeps the name). The unit column has the same database rule as every other unit column
 * (migration 0052 made those for the tables that existed then; this one makes its own, so 0052 stays as it shipped).
 */
const TABLES = ["price_requests", "price_request_lines", "price_request_suppliers"] as const;

export const priceRequests = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("price_requests")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("year", "integer", (c) => c.notNull())
      .addColumn("number", "integer", (c) => c.notNull())
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("title", "text", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("needed_by", "text")
      .addColumn("reply_by", "text")
      .addColumn("note", "text")
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("price_requests_number").on("price_requests").columns(["company_id", "year", "number"]).unique().execute();
    await db.schema.createIndex("price_requests_status").on("price_requests").columns(["company_id", "status"]).execute();

    await db.schema
      .createTable("price_request_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("request_id", "text", (c) => c.notNull().references("price_requests.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("ingredient_id", "text")
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("unit", "text", (c) => c.notNull())
      .addColumn("pack_note", "text")
      .addColumn("note", "text")
      .execute();
    await db.schema.createIndex("price_request_lines_request").on("price_request_lines").columns(["company_id", "request_id"]).execute();

    await db.schema
      .createTable("price_request_suppliers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("request_id", "text", (c) => c.notNull().references("price_requests.id").onDelete("cascade"))
      .addColumn("vendor_id", "text", (c) => c.notNull())
      .addColumn("vendor_name", "text", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("sent_at", "bigint")
      .addColumn("sent_how", "text")
      .addColumn("note", "text")
      .execute();
    await db.schema
      .createIndex("price_request_suppliers_vendor")
      .on("price_request_suppliers")
      .columns(["company_id", "request_id", "vendor_id"])
      .unique()
      .execute();

    // The same rule as every unit column: the database refuses a unit it does not know.
    const allowed = sql.raw(UNIT_NAMES.map((u) => `'${u}'`).join(", "));
    if (kind === "postgres") {
      await sql`alter table price_request_lines add constraint price_request_lines_unit_known check (unit in (${allowed}))`.execute(db);
      for (const t of TABLES) await enableCompanyIsolation(db, t);
    } else {
      for (const op of ["insert", "update of unit"])
        await sql`create trigger ${sql.raw(`price_request_lines_unit_known_${op.split(" ")[0]}`)} before ${sql.raw(op)} on price_request_lines
          when new.unit not in (${allowed})
          begin select raise(abort, 'price_request_lines.unit is not a unit the app knows'); end`.execute(db);
    }
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
  },
});
