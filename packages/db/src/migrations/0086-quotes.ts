import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { sql } from "kysely";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Quotes for customers (ADR 0038, phase Q1): who is offered (`quote_contacts`), the offer itself (`quotes` with its `quote_lines`),
 * what was sent (`quote_versions`, written once and never changed) and the answer (`quote_answers`, one per version).
 * Prices are whole cents. `cost_cents` on a line is the dish's cost when the line was made and is staff-only: it is left out of every
 * version and every answer for the customer. `sale_id` and `plan_ids` are plain data (no foreign key into an optional part).
 */
const TABLES = ["quote_contacts", "quotes", "quote_lines", "quote_versions", "quote_answers"] as const;

export const quotes = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    const own = (c: any) => c.notNull().references("companies.id").onDelete("cascade");
    const real = kind === "postgres" ? "double precision" : "real";
    await db.schema
      .createTable("quote_contacts")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("business", "text")
      .addColumn("vat_number", "text")
      .addColumn("email", "text")
      .addColumn("phone", "text")
      .addColumn("address", "text")
      .addColumn("language", "text", (c) => c.notNull().defaultTo("nl"))
      .addColumn("archived_at", "bigint")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("quote_contacts_name").on("quote_contacts").columns(["company_id", "name"]).execute();

    await db.schema
      .createTable("quotes")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("year", "integer", (c) => c.notNull())
      .addColumn("number", "integer", (c) => c.notNull())
      .addColumn("site_id", "text", (c) => c.notNull().references("sites.id"))
      .addColumn("contact_id", "text", (c) => c.notNull().references("quote_contacts.id"))
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("language", "text", (c) => c.notNull())
      .addColumn("audience", "text", (c) => c.notNull())
      .addColumn("service", "text", (c) => c.notNull())
      .addColumn("title", "text")
      .addColumn("event_day", "text")
      .addColumn("event_minute", "integer")
      .addColumn("guests", "integer")
      .addColumn("event_address", "text")
      .addColumn("valid_until", "text")
      .addColumn("note", "text")
      .addColumn("deposit_percent", "integer")
      .addColumn("sale_id", "text")
      .addColumn("plan_ids", "text")
      .addColumn("paid_at_till", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_by", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("updated_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("quotes_number").on("quotes").columns(["company_id", "year", "number"]).unique().execute();
    await db.schema.createIndex("quotes_status").on("quotes").columns(["company_id", "status"]).execute();

    await db.schema
      .createTable("quote_lines")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("quote_id", "text", (c) => c.notNull().references("quotes.id").onDelete("cascade"))
      .addColumn("position", "integer", (c) => c.notNull())
      .addColumn("heading", "text")
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("menu_item_id", "text")
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("qty", real, (c) => c.notNull())
      .addColumn("unit_cents", "bigint", (c) => c.notNull())
      .addColumn("vat_percent", real, (c) => c.notNull())
      .addColumn("cost_cents", "bigint")
      .addColumn("note", "text")
      .execute();
    await db.schema.createIndex("quote_lines_quote").on("quote_lines").columns(["company_id", "quote_id"]).execute();

    await db.schema
      .createTable("quote_versions")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("quote_id", "text", (c) => c.notNull().references("quotes.id").onDelete("cascade"))
      .addColumn("number", "integer", (c) => c.notNull())
      .addColumn("snapshot", "text", (c) => c.notNull())
      .addColumn("hash", "text", (c) => c.notNull())
      .addColumn("sent_by", "text")
      .addColumn("sent_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema
      .createIndex("quote_versions_number")
      .on("quote_versions")
      .columns(["company_id", "quote_id", "number"])
      .unique()
      .execute();

    await db.schema
      .createTable("quote_answers")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", own)
      .addColumn("quote_id", "text", (c) => c.notNull().references("quotes.id").onDelete("cascade"))
      .addColumn("version_id", "text", (c) => c.notNull().references("quote_versions.id"))
      .addColumn("answer", "text", (c) => c.notNull())
      .addColumn("source", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("message", "text")
      .addColumn("recorded_by", "text")
      .addColumn("answered_at", "bigint", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("quote_answers_version").on("quote_answers").columns(["company_id", "version_id"]).unique().execute();

    if (kind === "postgres") {
      for (const t of TABLES) await enableCompanyIsolation(db, t);
      await sql`create or replace function refuse_quote_version_change() returns trigger language plpgsql as $$
        begin raise exception 'a version of a quote that was sent cannot be changed'; end $$`.execute(db);
      await sql`create trigger quote_versions_locked before update or delete on quote_versions
        for each row execute function refuse_quote_version_change()`.execute(db);
      return;
    }
    for (const op of ["update", "delete"])
      await sql`create trigger ${sql.raw(`quote_versions_no_${op}`)} before ${sql.raw(op)} on quote_versions
        begin select raise(abort, 'a version of a quote that was sent cannot be changed'); end`.execute(db);
  },
  async down(db: Kysely<any>) {
    for (const t of [...TABLES].reverse()) await db.schema.dropTable(t).ifExists().execute();
    if (kind === "postgres") await sql`drop function if exists refuse_quote_version_change()`.execute(db);
  },
});
